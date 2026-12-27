import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "../helpers/png";

/**
 * #3192 图片查看器缩放几何 / 解码驻留 / 空白兜底回归；#3196 滚轮速率 / 双击复位 /
 * 终态错误态。
 *
 * 夹具：竖长图 1200×4800（原图，每次请求延迟 1500ms）+ 同宽高比预览 480×1920。
 * 预览经 `__biaoyue_image_preview__` 指向代理 URL（`?preview=1`），代理按查询参数
 * 分流：带 preview 走 480×1920，其余走 1200×4800。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3199");
const PROXY = "http://127.0.0.1:18767";

mkdirSync(ART, { recursive: true });

const PNG_FULL = makePngDataUrl(1200, 4800, [90, 140, 200]);
const PNG_PREVIEW = makePngDataUrl(480, 1920, [90, 140, 200]);
const PNG_FULL_2 = makePngDataUrl(2000, 1500, [200, 120, 90]);

const FULL_ASPECT = 1200 / 4800;
const FULL2_ASPECT = 2000 / 1500;

const DIR = [
  {
    path: "/Users/test/long-1.png",
    name: "long-1.png",
    kind: "image",
    target: "",
  },
  {
    path: "/Users/test/long-2.png",
    name: "long-2.png",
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

function pngBody(dataUrl: string): Buffer {
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((proxy) => {
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__: { convertFileSrc: (p: string) => string };
      }
    ).__TAURI_INTERNALS__;
    internals.convertFileSrc = (p: string) =>
      `${proxy}/${encodeURIComponent(p)}`;
  }, PROXY);
  await page.addInitScript(
    (items) => {
      (window as unknown as Record<string, unknown>).__biaoyue_media__ = items;
    },
    DIR as unknown as string,
  );
  await page.addInitScript((proxy) => {
    (window as unknown as Record<string, unknown>).__biaoyue_image_preview__ =
      `${proxy}/preview.png?preview=1`;
    // #3244：预览 URL 带路径标记，使预览层 src 能区分不同图片（切图测试断言
    // swap 后预览层 src 含新图文件名）。
    (
      window as unknown as Record<string, unknown>
    ).__biaoyue_image_preview_by_path__ = true;
  }, PROXY);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openImage(page: Page, fileName: string): Promise<void> {
  await page.evaluate((name) => {
    const w = window as unknown as BridgeWindow;
    w.__biaoyue_openFile__(`/Users/test/${name}`, "", name);
    w.__biaoyue_store__.getState().setScene("workspace");
  }, fileName);
}

/** sizer（wrapperRef）布局矩形：`[style*="max-content"] > div:last-child`。 */
async function wrapperRect(
  page: Page,
): Promise<{ x: number; y: number; w: number; h: number }> {
  return page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"] [style*="max-content"] > div:last-child',
    ) as HTMLElement | null;
    const r = (el as HTMLElement).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
}

/**
 * 内容层视觉矩形（含 content 层 transform）——预览期位移发生在 content 层，
 * sizer 布局矩形不含 transform，不能用来比对预览/提交一致性（#3248）。
 */
async function contentVisualRect(
  page: Page,
): Promise<{ x: number; y: number; w: number; h: number }> {
  return page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-content"]',
    ) as HTMLElement;
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
}

/**
 * content 层（#3248 transform-only）：
 *   - layoutW/H = offsetWidth/Height（不含 transform，恒为 1× 基准）
 *   - visualW/H = getBoundingClientRect（含 transform，即视觉尺寸）
 *   - transform = 行内 style.transform
 */
async function contentState(page: Page): Promise<{
  layoutW: number;
  layoutH: number;
  visualW: number;
  visualH: number;
  transform: string;
  willChange: string;
}> {
  return page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="image-preview-content"]',
    ) as HTMLElement | null;
    if (!el) {
      return {
        layoutW: 0,
        layoutH: 0,
        visualW: 0,
        visualH: 0,
        transform: "",
        willChange: "",
      };
    }
    const r = el.getBoundingClientRect();
    return {
      layoutW: el.offsetWidth,
      layoutH: el.offsetHeight,
      visualW: r.width,
      visualH: r.height,
      transform: el.style.transform,
      willChange: el.style.willChange,
    };
  });
}

async function imgState(page: Page): Promise<{
  fullNatural: number;
  fullVisible: boolean;
  previewVisible: boolean;
  placeholder: boolean;
  scrollLeft: number;
  scrollTop: number;
}> {
  return page.evaluate(() => {
    const full = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement | null;
    const preview = document.querySelector(
      '[data-testid="image-preview-lowres"]',
    ) as HTMLImageElement | null;
    const stage = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement | null;
    const vis = (el: HTMLImageElement | null): boolean => {
      if (!el) return false;
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.visibility !== "hidden" && r.width > 0 && r.height > 0;
    };
    return {
      fullNatural: full?.naturalWidth ?? 0,
      fullVisible: vis(full),
      previewVisible: vis(preview),
      placeholder: !!document.querySelector(
        '[data-testid="image-preview-placeholder"]',
      ),
      scrollLeft: stage?.scrollLeft ?? 0,
      scrollTop: stage?.scrollTop ?? 0,
    };
  });
}

async function wheelZoom(page: Page, deltaY: number): Promise<void> {
  await page.evaluate((d) => {
    const el = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    el.dispatchEvent(
      new WheelEvent("wheel", {
        ctrlKey: true,
        deltaY: d,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, deltaY);
}

/** 连发 n 个 ctrl+wheel（同一帧内，模拟触控板/滚轮连击）。 */
async function wheelBurst(
  page: Page,
  deltaY: number,
  count: number,
): Promise<void> {
  await page.evaluate(
    ([d, n]) => {
      const el = document.querySelector(
        '[data-testid="image-preview-scroll"]',
      ) as HTMLElement;
      for (let i = 0; i < n; i += 1) {
        el.dispatchEvent(
          new WheelEvent("wheel", {
            ctrlKey: true,
            deltaY: d,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    },
    [deltaY, count] as const,
  );
}

async function scalePercent(page: Page): Promise<number> {
  const text =
    (await page.getByTestId("image-view-scale").textContent()) ?? "100";
  return parseFloat(text);
}

test("滚轮缩放保持宽高比；缩回再放大不重新解码（不虚）", async ({ page }) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");

  // 首开放大：scale>1 强制挂载原图并解码，等 naturalSize 落定。
  for (let i = 0; i < 3; i += 1) await wheelZoom(page, -120);
  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(1200);

  // 宽高比须与原图一致（±2%）。
  await expect
    .poll(
      async () => {
        const r = await wrapperRect(page);
        return r.h > 0 ? r.w / r.h : 0;
      },
      { timeout: 3000 },
    )
    .toBeCloseTo(FULL_ASPECT, 2);
  await page.screenshot({ path: path.join(ART, "01-wheel-aspect.png") });

  // 缩回 1× 再放大：600ms 内原图可见且低清层隐藏（驻留，不重解码）。
  for (let i = 0; i < 3; i += 1) await wheelZoom(page, 120);
  await wheelZoom(page, 120);
  await page.waitForTimeout(150);
  for (let i = 0; i < 3; i += 1) await wheelZoom(page, -120);
  await expect
    .poll(
      async () => {
        const s = await imgState(page);
        return s.fullVisible && !s.previewVisible;
      },
      { timeout: 600 },
    )
    .toBe(true);
  await page.screenshot({ path: path.join(ART, "02-rezoom-no-redecode.png") });
});

test("捏合预览与提交后位置一致（不跑偏）", async ({ page }) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  // 首开放大挂载原图并解码，等 naturalSize 落定（预览层就绪后原图按需挂载）。
  for (let i = 0; i < 3; i += 1) await wheelZoom(page, -120);
  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(1200);

  const mid = await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const r = stage.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  const target = page.locator('[data-testid="image-preview-img"]');

  await page.evaluate(
    ({ mx, my }) => {
      const el = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLElement;
      const start = new Event("gesturestart", { bubbles: false });
      Object.assign(start, { clientX: mx, clientY: my });
      el.dispatchEvent(start);
      const change = new Event("gesturechange", { bubbles: false });
      Object.assign(change, { clientX: mx, clientY: my, scale: 1.6 });
      el.dispatchEvent(change);
    },
    { mx: mid.x, my: mid.y },
  );

  await page.waitForTimeout(120);
  // #3248：比对内容层视觉矩形（预览位移在 content 层；sizer 布局矩形不变）。
  const during = await contentVisualRect(page);
  await page.screenshot({ path: path.join(ART, "03-pinch-preview.png") });

  await page.evaluate(
    ({ mx, my }) => {
      const el = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLElement;
      const end = new Event("gestureend", { bubbles: false });
      Object.assign(end, { clientX: mx, clientY: my });
      el.dispatchEvent(end);
    },
    { mx: mid.x, my: mid.y },
  );

  await page.waitForTimeout(150);
  const after = await contentVisualRect(page);
  await page.screenshot({ path: path.join(ART, "04-pinch-commit.png") });

  expect(Math.abs(during.x - after.x)).toBeLessThan(2);
  expect(Math.abs(during.y - after.y)).toBeLessThan(2);

  const stageRect = await page.evaluate(() => {
    const r = (
      document.querySelector(
        '[data-testid="image-preview-scroll"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  expect(after.x + after.w > stageRect.x).toBe(true);
  expect(after.x < stageRect.x + stageRect.w).toBe(true);
  expect(after.y + after.h > stageRect.y).toBe(true);
  expect(after.y < stageRect.y + stageRect.h).toBe(true);
  await expect(target).toBeVisible();
});

test("捏合锚点在非中心时提交后内容点仍在视口原位（#3228-a）", async ({
  page,
}) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  for (let i = 0; i < 3; i += 1) await wheelZoom(page, -120);
  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(1200);
  await page.waitForTimeout(150);

  // 非中心锚点（25%, 30%）：避开中心才能暴露 #3228-a 的 16px 偏移。
  const geo = await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const r = stage.getBoundingClientRect();
    const midX = r.left + r.width * 0.25;
    const midY = r.top + r.height * 0.3;
    // #3278：手势 geo 与滚轮同源——取内容层视觉矩形（含 transform）的比例。
    const content = document.querySelector(
      '[data-testid="image-preview-content"]',
    ) as HTMLElement;
    const cr = content.getBoundingClientRect();
    return {
      stageLeft: r.left,
      stageTop: r.top,
      midX,
      midY,
      fx: (midX - cr.left) / cr.width,
      fy: (midY - cr.top) / cr.height,
    };
  });

  await page.evaluate(
    ({ mx, my }) => {
      const el = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLElement;
      const start = new Event("gesturestart", { bubbles: false });
      Object.assign(start, { clientX: mx, clientY: my });
      el.dispatchEvent(start);
      const change = new Event("gesturechange", { bubbles: false });
      Object.assign(change, { clientX: mx, clientY: my, scale: 1.5 });
      el.dispatchEvent(change);
    },
    { mx: geo.midX, my: geo.midY },
  );
  await page.waitForTimeout(120);
  await page.evaluate(
    ({ mx, my }) => {
      const el = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLElement;
      const end = new Event("gestureend", { bubbles: false });
      Object.assign(end, { clientX: mx, clientY: my });
      el.dispatchEvent(end);
    },
    { mx: geo.midX, my: geo.midY },
  );
  await page.waitForTimeout(200);

  // 不变式：提交后该内容点仍在手势中点的视口位置（±2px）；旧实现偏 16px。
  // #3248：用 content 层 getBoundingClientRect（含 transform）直接取视口坐标，
  // 避免 sizer offsetLeft 与滚动补偿之间的坐标系混淆。
  const after = await page.evaluate(() => {
    const box = document.querySelector(
      '[data-testid="image-preview-content"]',
    ) as HTMLElement;
    const stage = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const r = box.getBoundingClientRect();
    return {
      rectLeft: r.left,
      rectTop: r.top,
      rectW: r.width,
      rectH: r.height,
      stageLeft: stage.getBoundingClientRect().left,
      stageTop: stage.getBoundingClientRect().top,
    };
  });
  const localX = after.rectLeft + geo.fx * after.rectW;
  const localY = after.rectTop + geo.fy * after.rectH;
  expect(Math.abs(localX - geo.midX)).toBeLessThan(2);
  expect(Math.abs(localY - geo.midY)).toBeLessThan(2);
  await page.screenshot({ path: path.join(ART, "13-pinch-anchor.png") });
});

test("切图后旧宽高比不残留（swap 后严格匹配新图比例）", async ({ page }) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    if (url.includes("long-2")) {
      await new Promise((r) => setTimeout(r, 1500));
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_FULL_2),
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  for (let i = 0; i < 2; i += 1) await wheelZoom(page, -120);
  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(1200);
  await page.waitForTimeout(150);

  await page.getByTestId("image-view-next").click();

  // #3244：延迟重置 —— 新图预解码期间包装层保持旧比例（旧预览仍在显示），
  // 这是预期行为，不再要求「加载期就匹配新比例」。swap 完成后（预览层 src
  // 切到 long-2）包装层必须严格匹配新图比例。
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const preview = document.querySelector(
            '[data-testid="image-preview-lowres"]',
          ) as HTMLImageElement | null;
          return preview?.getAttribute("src")?.includes("long-2") ?? false;
        }),
      { timeout: 10000, intervals: [30] },
    )
    .toBe(true);

  // swap 后：包装层宽高比须与新图自然宽高比一致（±2%）。
  await expect
    .poll(
      async () => {
        const s = await imgState(page);
        const r = await wrapperRect(page);
        if (r.h <= 0) return false;
        const aspect = r.w / r.h;
        const want = s.fullNatural === 2000 ? FULL2_ASPECT : FULL_ASPECT;
        return Math.abs(aspect - want) / want < 0.02;
      },
      { timeout: 10000, intervals: [30] },
    )
    .toBe(true);

  // 放大以挂载新图原图并解码，确认 naturalSize 亦为新图。
  for (let i = 0; i < 2; i += 1) await wheelZoom(page, -120);

  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(2000);
  const r = await wrapperRect(page);
  expect(r.h > 0 ? r.w / r.h : 0).toBeCloseTo(FULL2_ASPECT, 2);
  await page.screenshot({ path: path.join(ART, "05-path-change-aspect.png") });
});

test("原图首次失败自动重试一次后可见（不永久空白）", async ({ page }) => {
  await boot(page);
  let fullAttempts = 0;
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    fullAttempts += 1;
    if (fullAttempts === 1) {
      await route.fulfill({
        status: 404,
        contentType: "text/plain",
        body: "no",
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 800));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  // 首开放大挂载原图：第一次 404 → 重试 → 第二次 200 解码出 naturalSize。
  for (let i = 0; i < 3; i += 1) await wheelZoom(page, -120);
  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(1200);
  const state = await imgState(page);
  expect(state.fullVisible).toBe(true);
  expect(state.placeholder).toBe(false);
  await page.screenshot({ path: path.join(ART, "06-error-retry.png") });
});

test("ctrl+滚轮小步缩放不飙到最大", async ({ page }) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  // 等查看器就绪（控制条出现 = 滚轮监听已挂载），避免连发落在监听挂载前。
  await expect(page.getByTestId("image-view-scale")).toBeVisible();
  // 触控板小步滚动：20 个 deltaY=-4 同帧连发。旧实现按事件连乘 1.08^20≈4.66
  // 直接飞出上限；新实现按滚动距离累积后每帧钳到 [0.8,1.25]。
  await wheelBurst(page, -4, 20);
  await page.waitForTimeout(400);
  const small = await scalePercent(page);
  expect(small).toBeLessThanOrEqual(135);
  await page.screenshot({
    path: path.join(ART, "07-trackpad-small-steps.png"),
  });

  // 鼠标滚轮三格（deltaY=-120）：每帧最多 1.25，仍应 ≤200%。
  await wheelBurst(page, -120, 3);
  await page.waitForTimeout(400);
  const notches = await scalePercent(page);
  expect(notches).toBeGreaterThan(small);
  expect(notches).toBeLessThanOrEqual(200);
});

test("缩小后双击恢复默认比例", async ({ page }) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  // 等查看器就绪（控制条出现 = 滚轮监听已挂载），避免连发落在监听挂载前。
  await expect(page.getByTestId("image-view-scale")).toBeVisible();
  // 缩到 100% 以下：三格 deltaY=+120（每帧钳到 0.8）。停顿提交 140ms——
  // 高负载下定时器会延迟，轮询替代固定 300ms 等待（不削弱意图）。
  await wheelBurst(page, 120, 3);
  await expect
    .poll(async () => scalePercent(page), { timeout: 3000 })
    .toBeLessThan(100);

  // 双击滚动容器中心：此时原图未挂载（scale≤1），旧实现双击落在容器上无响应。
  await page.getByTestId("image-preview-scroll").dblclick();
  await expect
    .poll(async () => scalePercent(page), { timeout: 3000 })
    .toBe(100);
  await page.screenshot({ path: path.join(ART, "08-dblclick-reset.png") });
});

test("原图终态失败显示错误态并可重试", async ({ page }) => {
  await boot(page);
  let fullOk = false;
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      if (!fullOk) {
        await route.fulfill({
          status: 404,
          contentType: "text/plain",
          body: "no",
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    if (!fullOk) {
      await route.fulfill({
        status: 404,
        contentType: "text/plain",
        body: "no",
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 800));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  // 等查看器就绪（控制条出现 = 滚轮监听已挂载），避免连发落在监听挂载前。
  await expect(page.getByTestId("image-view-scale")).toBeVisible();
  // 放大挂载原图：原图与预览都 404（预览不可见 → 错误块可见），两次失败后
  // 进入终态错误块。
  await wheelBurst(page, -120, 3);
  const error = page.getByTestId("image-preview-error");
  await expect(error).toBeVisible({ timeout: 10000 });
  await page.screenshot({ path: path.join(ART, "09-error-state.png") });

  // 翻转路由为可用，点重试：重建原图元素重新取，错误块消失、原图可见。
  fullOk = true;
  await page.getByTestId("image-preview-retry").click();
  await expect(error).toHaveCount(0, { timeout: 10000 });
  await expect(page.getByTestId("image-preview-img")).toBeVisible();
  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(1200);
  await page.screenshot({ path: path.join(ART, "10-error-retry.png") });
});

test("滚轮缩放预览走 transform，停顿后一次提交布局", async ({ page }) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(1200);

  // #3248：预览期只写 content 层 transform；sizer 布局宽（offsetWidth）不变，
  // content 层布局宽恒为 1× 基准（也不变）。
  const before = await contentState(page);
  const sizerBefore = await wrapperRect(page);

  await wheelBurst(page, -120, 3);
  // 等一帧让 rAF 预览写 transform（停顿提交在 140ms 后），布局宽尚未变。
  const during = await page.evaluate(
    () =>
      new Promise<{
        transform: string;
        layoutW: number;
        visualW: number;
      }>((resolve) => {
        requestAnimationFrame(() => {
          const el = document.querySelector(
            '[data-testid="image-preview-content"]',
          ) as HTMLElement;
          resolve({
            transform: el.style.transform,
            layoutW: el.offsetWidth,
            visualW: el.getBoundingClientRect().width,
          });
        });
      }),
  );
  expect(during.transform).not.toBe("");
  expect(during.transform).toContain("scale");
  // 预览期 content 布局宽不变（= 1× 基准），视觉宽已放大。
  expect(during.layoutW).toBe(before.layoutW);
  expect(during.visualW).toBeGreaterThan(before.visualW);

  // 停顿 140ms 后一次性提交：倍率落定、sizer 布局宽长大，content 层 transform
  // 的 translate 归零（#3271：合成事件无坐标 → 中心锚点 → 与居中布局一致 →
  // 偏移 0），只保留 scale(newScale)。
  await expect
    .poll(async () => scalePercent(page), { timeout: 1000 })
    .toBeGreaterThan(100);
  const after = await contentState(page);
  const sizerAfter = await wrapperRect(page);
  expect(after.layoutW).toBe(before.layoutW);
  expect(after.transform).toMatch(
    /translate\(-?0(?:\.0+)?px, -?0(?:\.0+)?px\)/,
  );
  expect(after.transform).toContain("scale");
  expect(sizerAfter.w).toBeGreaterThan(sizerBefore.w);
  await page.screenshot({ path: path.join(ART, "11-wheel-settle.png") });
});

test("100% 时原图已挂载预载，放大即时清晰", async ({ page }) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  // 不缩放等原图解码完成：活动页签下原图常驻挂载，100% 时仅隐藏。
  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(1200);
  const at100 = await page.evaluate(() => {
    const full = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement | null;
    if (!full) return { count: 0, visibility: "" };
    return {
      count: 1,
      visibility: getComputedStyle(full).visibility,
    };
  });
  expect(at100.count).toBe(1);
  expect(at100.visibility).toBe("hidden");

  // 放大：原图已在 DOM 且已解码 → 立即可见，低清层让位。
  await wheelBurst(page, -120, 3);
  await expect
    .poll(
      async () => {
        const s = await imgState(page);
        return s.fullVisible && !s.previewVisible;
      },
      { timeout: 600 },
    )
    .toBe(true);
  await page.screenshot({ path: path.join(ART, "12-full-preloaded.png") });
});

// #3271：fits（图不溢出内容盒）时滚轮缩放须按指针锚定，指针下的内容点不漂移。
// 旧实现 fits 恒居中，宽窗格 100% 放大绕视口中心生长 → 内容点左/右漂（真机
// /tmp/biaoyue-zoom.log 实测 X −56..+5px、Y −115..+0.5px）。
test("fits 时 ctrl+滚轮按指针锚定（内容点不漂移）#3271", async ({ page }) => {
  // 全屏：内容盒 = 视口宽 − 32，图（960 基准）在盒内留有充足余量，锚点不被
  // 边缘 clamp 截断（窗格宽 1220 时近满宽会 clamp，测不出锚点精度）。
  await page.setViewportSize({ width: 1500, height: 900 });
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  await expect(page.getByTestId("image-view-scale")).toBeVisible();
  await page.getByTestId("image-view-fullscreen").click();
  await page.waitForTimeout(200);
  await page.getByTestId("image-preview-lowres").waitFor({ state: "visible" });
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const p = document.querySelector(
            '[data-testid="image-preview-lowres"]',
          ) as HTMLImageElement | null;
          return !!p && p.complete && p.naturalWidth > 0;
        }),
      { timeout: 8000 },
    )
    .toBe(true);
  // 等提交稳定（100% 居中态）。
  await page.waitForTimeout(200);

  const stageBox = (await page
    .getByTestId("image-preview-scroll")
    .boundingBox())!;
  // 非中心锚点（1/3 宽、40% 高）——中心锚点无法暴露漂移。
  const P = {
    x: stageBox.x + stageBox.width / 3,
    y: stageBox.y + stageBox.height * 0.4,
  };
  await page.mouse.move(P.x, P.y);

  // 指针下的内容点在缩放前后须保持不动（锚点定义）。
  const driftAfter = async (
    label: string,
    dy: number,
  ): Promise<{ dx: number; dy: number }> => {
    const before = await contentVisualRect(page);
    const fx = (P.x - before.x) / before.w;
    const fy = (P.y - before.y) / before.h;
    await page.mouse.move(P.x, P.y);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, dy);
    await page.keyboard.up("Control");
    await page.waitForTimeout(400);
    const after = await contentVisualRect(page);
    const d = {
      dx: after.x + fx * after.w - P.x,
      dy: after.y + fy * after.h - P.y,
    };
    // eslint-disable-next-line no-console -- 探针输出供真机/调试比对
    console.log(`[anchor-${label}]`, JSON.stringify(d));
    return d;
  };

  const in1 = await driftAfter("in1", -120);
  expect(Math.abs(in1.dx)).toBeLessThan(2);
  expect(Math.abs(in1.dy)).toBeLessThan(2);

  // 第二段会话（连续放大）不得因平移补偿残留而跳变。
  const in2 = await driftAfter("in2", -120);
  expect(Math.abs(in2.dx)).toBeLessThan(2);
  expect(Math.abs(in2.dy)).toBeLessThan(2);

  const out1 = await driftAfter("out1", 120);
  expect(Math.abs(out1.dx)).toBeLessThan(2);
  expect(Math.abs(out1.dy)).toBeLessThan(2);

  const out2 = await driftAfter("out2", 120);
  expect(Math.abs(out2.dx)).toBeLessThan(2);
  expect(Math.abs(out2.dy)).toBeLessThan(2);
  await page.screenshot({ path: path.join(ART, "14-fits-wheel-anchor.png") });
});

// #3277：捏合提交时若最后一次 gesturechange 与 gestureend 在同一任务内到达
// （中间没有 rAF，commitGesture 的 cancelAnimationFrame 使该次 change 的目标
// 永不被计算），旧实现提交的 target 仍是上一次 rAF 的旧倍率几何，而 setScale
// 用新倍率 → 指针锚点跳位（真机 X 漂 ~66px / Y ~35px）。
// 判据：提交后「指针下的内容点」仍在指针视口位置（±2px）——与 computePinchTarget
// 的锚点公式同式（溢出态 left=16，scroll = clamp(left + fx·newW − anchorX)）。
test("捏合提交按最终倍率重算目标：末次 change 与 end 同任务不跳位（#3277）", async ({
  page,
}) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  // 先放大到溢出态（2.2×）：fits 态下旧 bug 的 target 错配被夹取掩盖。
  await page.getByTestId("image-view-zoom-in").click();
  await page.getByTestId("image-view-zoom-in").click();
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => r(null))),
  );
  await expect
    .poll(async () => (await imgState(page)).fullNatural, { timeout: 15000 })
    .toBe(1200);
  await page.waitForTimeout(150);

  // 非中心锚点（25%, 30%）：中心锚点下漂移会被对称性掩盖。
  // 先记录手势前该视口点对应图片布局盒的内容比例（pinch-start geo 同式）。
  const mid = await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const r = stage.getBoundingClientRect();
    const mx = r.left + r.width * 0.25;
    const my = r.top + r.height * 0.3;
    // #3278：与手势/滚轮 geo 同源——取内容层视觉矩形比例。
    const content = document.querySelector(
      '[data-testid="image-preview-content"]',
    ) as HTMLElement;
    const cr = content.getBoundingClientRect();
    return {
      mx,
      my,
      fx0: (mx - cr.left) / cr.width,
      fy0: (my - cr.top) / cr.height,
    };
  });

  // 第一次 change(1.1) 后等 rAF 落地（预览与 target 同步到 1.1×）。
  await page.evaluate(
    ({ mx, my }) => {
      const el = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLElement;
      const fire = (type: string, scale: number): void => {
        const e = new Event(type, { bubbles: false });
        Object.assign(e, { clientX: mx, clientY: my, scale });
        el.dispatchEvent(e);
      };
      fire("gesturestart", 1);
      fire("gesturechange", 1.1);
    },
    { mx: mid.mx, my: mid.my },
  );
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => r(null))),
  );

  // 第二次 change(0.9) 后等 rAF 落地：预览与 target 同步到 0.9×（旧实现会停留
  // 在此 target）；随后末次 change(1.05) 与 end 同任务 → 提交倍率 1.05。
  await page.evaluate(
    ({ mx, my }) => {
      const el = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLElement;
      const e = new Event("gesturechange", { bubbles: false });
      Object.assign(e, { clientX: mx, clientY: my, scale: 0.9 });
      el.dispatchEvent(e);
    },
    { mx: mid.mx, my: mid.my },
  );
  await page.evaluate(
    ([fx, fy]) => {
      (
        window as unknown as {
          __pinch3277_fx__: number;
          __pinch3277_fy__: number;
        }
      ).__pinch3277_fx__ = fx;
      (
        window as unknown as {
          __pinch3277_fx__: number;
          __pinch3277_fy__: number;
        }
      ).__pinch3277_fy__ = fy;
    },
    [mid.fx0, mid.fy0] as const,
  );
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => r(null))),
  );

  await page.evaluate(
    ({ mx, my }) => {
      const el = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLElement;
      const fire = (type: string, scale: number): void => {
        const e = new Event(type, { bubbles: false });
        Object.assign(e, { clientX: mx, clientY: my, scale });
        el.dispatchEvent(e);
      };
      fire("gesturechange", 1.05);
      fire("gestureend", 1.05);
    },
    { mx: mid.mx, my: mid.my },
  );
  await page.waitForTimeout(200);

  // 锚点不变式：指针下的内容点仍在指针视口位置（±2px）。
  // 用 computePinchTarget 同式：anchorX = clamp(ax + 16, 0, clientW)；
  // 溢出态 left=16、scroll = clamp(left + fx·newW − anchorX, 0, newW + 32 − clientW)。
  const res = await page.evaluate(
    ({ mx, my }) => {
      const stage = document.querySelector(
        '[data-testid="image-preview-scroll"]',
      ) as HTMLElement;
      const box = document.querySelector(
        '[data-testid="image-preview-content"]',
      ) as HTMLElement;
      const sizer = box.parentElement as HTMLElement;
      const sr = stage.getBoundingClientRect();
      const br = box.getBoundingClientRect();
      const ax = mx - sr.left - 16;
      const ay = my - sr.top - 16;
      const fx0 = (
        window as unknown as { __pinch3277_fx__: number }
      ).__pinch3277_fx__;
      const fy0 = (
        window as unknown as { __pinch3277_fy__: number }
      ).__pinch3277_fy__;
      const contentW = stage.clientWidth - 32;
      const contentH = stage.clientHeight - 32;
      const clientW = stage.clientWidth;
      const clientH = stage.clientHeight;
      const newW = sizer.offsetWidth;
      const newH = sizer.offsetHeight;
      const fx = fx0;
      const fy = fy0;
      const anchorX = Math.min(Math.max(ax + 16, 0), clientW);
      const anchorY = Math.min(Math.max(ay + 16, 0), clientH);
      const maxLeft = Math.max(0, newW + 32 - clientW);
      const maxTop = Math.max(0, newH + 32 - clientH);
      const left = 16;
      const top = 16;
      const scrollLeft = Math.min(
        Math.max(left + fx * newW - anchorX, 0),
        maxLeft,
      );
      const scrollTop = Math.min(
        Math.max(top + fy * newH - anchorY, 0),
        maxTop,
      );
      // 内容点在视口中的位置 = 容器内容盒 + sizer offset + fx·newW − scroll。
      const localX = 16 + sizer.offsetLeft + fx * newW - scrollLeft;
      const localY = 16 + sizer.offsetTop + fy * newH - scrollTop;
      return {
        dX: localX - (mx - sr.left),
        dY: localY - (my - sr.top),
        scrollDriftX: stage.scrollLeft - scrollLeft,
        scrollDriftY: stage.scrollTop - scrollTop,
      };
    },
    { mx: mid.mx, my: mid.my },
  );
  expect(Math.abs(res.dX)).toBeLessThan(2);
  expect(Math.abs(res.dY)).toBeLessThan(2);
  // 提交滚动须等于按最终倍率算出的锚定滚动（旧实现用旧倍率 target → 漂移）。
  expect(Math.abs(res.scrollDriftX)).toBeLessThan(1);
  expect(Math.abs(res.scrollDriftY)).toBeLessThan(1);
  await page.screenshot({ path: path.join(ART, "15-pinch-commit-final-scale.png") });
});

// #3278：fx/fy 改用「内容层视觉矩形」比例——旧式用 round(base×scale) 的 sizer
// 宽算比例，与真实视觉宽 base×scale 有 ≤0.5px 误差，放大到 4× 会变成提交瞬间
// 数 px 的锚点漂移（真机「小漂移」）。判据：从缩小态滚轮放大到 400% 后，指针下
// 的内容点仍在指针视口位置（±1.5px）。
test("滚轮放大到 400% 后指针内容点不漂移（fx/fy 视觉矩形比例）#3278", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  await expect(page.getByTestId("image-view-scale")).toBeVisible();
  await page.getByTestId("image-preview-lowres").waitFor({ state: "visible" });
  await page.waitForTimeout(200);

  const stageBox = (await page
    .getByTestId("image-preview-scroll")
    .boundingBox())!;
  // 取整：MouseEvent.clientX 是 long——带小数的 P 会让事件的 clientX 截断，
  // 锚点差半 px 放大到 4× 就成数 px 假漂移。
  const P = {
    x: Math.round(stageBox.x + stageBox.width * 0.38),
    y: Math.round(stageBox.y + stageBox.height * 0.42),
  };

  // 每帧派发一次带真实光标的 ctrl+wheel（同帧合并、跨帧累积），整段是一个会话。
  const wheelSession = async (
    deltaPerFrame: number,
    frames: number,
  ): Promise<void> => {
    await page.evaluate(
      async ({ x, y, d, n }) => {
        const el = document.querySelector(
          '[data-testid="image-preview-scroll"]',
        ) as HTMLElement;
        for (let i = 0; i < n; i += 1) {
          el.dispatchEvent(
            new WheelEvent("wheel", {
              ctrlKey: true,
              deltaY: d,
              clientX: x,
              clientY: y,
              bubbles: true,
              cancelable: true,
            }),
          );
          await new Promise<void>((r) =>
            requestAnimationFrame(() => r()),
          );
        }
      },
      { x: P.x, y: P.y, d: deltaPerFrame, n: frames },
    );
    await page.waitForTimeout(400);
  };

  // 先滚轮缩小到 ~0.5×（fits 小倍率）。
  await wheelSession(360, 4);
  expect(await scalePercent(page)).toBeLessThan(70);

  // 会话起点（提交态）的视觉矩形 → 指针下的内容点比例（与生产会话同源）。
  const before = await contentVisualRect(page);
  const fx = (P.x - before.x) / before.w;
  const fy = (P.y - before.y) / before.h;

  // 一把放大到上限 400%：同一会话多帧累积（中间不提交，rAF 连续预览）。
  await wheelSession(-480, 16);
  expect(await scalePercent(page)).toBeCloseTo(400, 0);

  const after = await contentVisualRect(page);
  const dX = after.x + fx * after.w - P.x;
  const dY = after.y + fy * after.h - P.y;
  expect(Math.abs(dX)).toBeLessThan(1.5);
  expect(Math.abs(dY)).toBeLessThan(1.5);
  await page.screenshot({ path: path.join(ART, "16-wheel-4x-anchor.png") });
});

// #3287：WKWebView 捏合会同时派发 gesture* 与 ctrlKey wheel（同 #2085 imageLightbox）。
// 旧实现只在 gestureActive 期间忽略 wheel，gestureend 之后尾部的 ctrl+wheel 会另起
// 一个滚轮会话（在提交前旧 scale 上再乘一档 + 鼠标位锚点），真机表现为捏合「左右
// 小晃、位置位移」。判据：gestureend 后同任务派发的 ctrl+wheel 不得再叠加缩放（150%
// 不被推到 ~188%/125%），而去重窗口（200ms）过后真实 ctrl+wheel 仍可缩放。
test("捏合双派发去重：gesture 结束后的尾部 ctrl+wheel 不叠加缩放（#3287）", async ({
  page,
}) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  await expect(page.getByTestId("image-view-scale")).toBeVisible();
  await page.getByTestId("image-preview-lowres").waitFor({ state: "visible" });
  await page.waitForTimeout(200);
  expect(await scalePercent(page)).toBeCloseTo(100, 0);

  await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLElement;
    const stage = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const fireGesture = (type: string, scale?: number): void => {
      const e = new Event(type, { bubbles: false });
      Object.assign(e, { clientX: 600, clientY: 300, scale });
      img.dispatchEvent(e);
    };
    fireGesture("gesturestart", 1);
    fireGesture("gesturechange", 1.5);
    fireGesture("gestureend", 1.5);
    // 同一捏合尾部 WebKit 同时派发的 ctrl+wheel（3 个事件，单帧钳 1.25 档）。
    for (let i = 0; i < 3; i += 1) {
      stage.dispatchEvent(
        new WheelEvent("wheel", {
          ctrlKey: true,
          deltaY: -120,
          clientX: 600,
          clientY: 300,
          bubbles: true,
          cancelable: true,
        }),
      );
    }
  });
  await page.waitForTimeout(500);
  expect(await scalePercent(page)).toBeCloseTo(150, 0);

  // 去重窗口过后，真实的 ctrl+wheel 仍生效（窗口是 200ms，不是永久屏蔽）。
  await page.waitForTimeout(300);
  await wheelZoom(page, -120);
  await page.waitForTimeout(400);
  expect(await scalePercent(page)).toBeGreaterThan(150);
  await page.screenshot({ path: path.join(ART, "17-gesture-wheel-dedupe.png") });
});

// #3290：fits 态锚点夹取滑动——旧 computePinchTarget 把 fits 可视 left 夹回
// [16, 16+(contentW−newW)]，newW≈contentW 时区间塌缩，指针锚点被钉边（真机
// 复算误差 wheel +142.8px / pinch +187.6px，缩放途中画面随锚点滑动 = 左右小晃
// + 位置位移）。判据：全屏 fits 余量充足时，从 100% 捏合到「接近满宽仍 fits」
// 再进溢出，预览中与提交后指针下内容点都留在指针处（±2px；旧实现 X 偏 ~190px）。
test("fits 近满宽捏合不夹取：预览与提交指针内容点都留在原位（#3290）", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview=1") || url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_PREVIEW),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_FULL),
    });
  });

  await openImage(page, "long-1.png");
  await expect(page.getByTestId("image-view-scale")).toBeVisible();
  await page.getByTestId("image-view-fullscreen").click();
  await page.waitForTimeout(200);
  await page.getByTestId("image-preview-lowres").waitFor({ state: "visible" });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const p = document.querySelector(
          '[data-testid="image-preview-lowres"]',
        ) as HTMLImageElement | null;
        return !!p && p.complete && p.naturalWidth > 0;
      }),
    )
    .toBe(true);
  await page.waitForTimeout(200);
  expect(await scalePercent(page)).toBeCloseTo(100, 0);

  const geo = await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    const content = document.querySelector(
      '[data-testid="image-preview-content"]',
    ) as HTMLElement;
    const sr = stage.getBoundingClientRect();
    const cr = content.getBoundingClientRect();
    const contentW = stage.clientWidth - 32;
    const baseW = cr.width;
    // s1：newW = contentW − 8（fits 但离满宽仅 8px，旧夹取区间塌缩到 [16,24]）；
    // s2：再放大到溢出。
    const s1 = (contentW - 8) / baseW;
    const s2 = s1 + 0.3;
    const px = Math.round(cr.left + cr.width * 0.1);
    const py = Math.round(sr.top + stage.clientHeight * 0.35);
    return {
      px,
      py,
      s1,
      s2,
      fx: (px - cr.left) / cr.width,
      fy: (py - cr.top) / cr.height,
    };
  });

  const fire = async (type: string, scale?: number): Promise<void> => {
    await page.evaluate(
      ({ t, s, x, y }) => {
        const img = document.querySelector(
          '[data-testid="image-preview-img"]',
        ) as HTMLElement;
        const e = new Event(t, { bubbles: false });
        Object.assign(e, { clientX: x, clientY: y, scale: s });
        img.dispatchEvent(e);
      },
      { t: type, s: scale, x: geo.px, y: geo.py },
    );
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => r(null))),
    );
  };

  const drift = async (): Promise<{ dx: number; dy: number }> => {
    const r = await contentVisualRect(page);
    return {
      dx: r.x + geo.fx * r.w - geo.px,
      dy: r.y + geo.fy * r.h - geo.py,
    };
  };

  await fire("gesturestart", 1);
  await fire("gesturechange", geo.s1);
  const d1 = await drift();
  expect(Math.abs(d1.dx)).toBeLessThan(2);
  expect(Math.abs(d1.dy)).toBeLessThan(2);

  await fire("gesturechange", geo.s2);
  const d2 = await drift();
  expect(Math.abs(d2.dx)).toBeLessThan(2);
  expect(Math.abs(d2.dy)).toBeLessThan(2);

  await fire("gestureend", geo.s2);
  await page.waitForTimeout(200);
  const d3 = await drift();
  expect(Math.abs(d3.dx)).toBeLessThan(2);
  expect(Math.abs(d3.dy)).toBeLessThan(2);
  // 锚点把图推出盒外后仍可达：slack 扩出滚动区（被推出部分可经拖拽/滚动找回）。
  const reach = await page.evaluate(() => {
    const stage = document.querySelector(
      '[data-testid="image-preview-scroll"]',
    ) as HTMLElement;
    return stage.scrollWidth - stage.clientWidth;
  });
  expect(reach).toBeGreaterThan(50);
  await page.screenshot({ path: path.join(ART, "18-fits-anchor-free.png") });
});
