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
// 竖图（1200×2400）：用于验证 swap 后包装层宽高比切到新图比例。
const PNG_TALL = makePngDataUrl(1200, 2400, [200, 90, 90]);
const pngBody = (dataUrl: string): Buffer =>
  Buffer.from(dataUrl.split(",")[1], "base64");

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

async function boot(
  page: Page,
  opts: { preview?: boolean } = {},
): Promise<void> {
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
  // #3244：切图保留旧帧的「帧」是 1920px 预览层；注入预览 URL 让旧预览层真实
  // 存在（否则旧帧是原图层，切图即随 key 重挂消失，测不到延迟重置语义）。
  // URL 带路径标记（preview=pic-1），使预览层 src 能区分两张图。
  if (opts.preview !== false) {
    await page.addInitScript((proxy) => {
      (window as unknown as Record<string, unknown>).__biaoyue_image_preview__ =
        `${proxy}/preview.png?preview=1`;
      (
        window as unknown as Record<string, unknown>
      ).__biaoyue_image_preview_by_path__ = true;
    }, PROXY);
  }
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
  previewSrc: string;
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
    // #3244：切图期间「上一帧」就是仍然挂载的预览层（旧 src 未清，新图就绪后
    // 原子替换）。离场覆盖层 image-preview-previous 已移除。
    const preview = document.querySelector(
      '[data-testid="image-preview-lowres"]',
    ) as HTMLImageElement | null;
    const placeholder = document.querySelector(
      '[data-testid="image-preview-placeholder"]',
    );
    const cs = img ? getComputedStyle(img) : null;
    const visibleImgs = Array.from(
      document.querySelectorAll(
        '[data-testid="image-preview-img"], [data-testid="image-preview-lowres"]',
      ),
    ).filter((el) => {
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && s.visibility !== "hidden";
    });
    return {
      src: img?.getAttribute("src") ?? "",
      currentSrc: img?.currentSrc ?? "",
      previewSrc: preview?.getAttribute("src") ?? "",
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

  // pic-1 立即就绪；pic-2 的预览与原图都延迟 2s —— 加载期被稳定拉长。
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
    if (
      url.includes("preview.png") ||
      url.includes("preview=1") ||
      url.includes("pic-1")
    ) {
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
  // #3244：默认显示 1920px 预览层（原图按需挂载、100% 时隐藏），就绪断言读预览层。
  const img = page.getByTestId("image-preview-lowres");
  await img.waitFor({ timeout: 10000, state: "visible" });
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, {
      timeout: 8000,
    })
    .toContain("pic-1");

  const before = await readImgState(page);
  expect(before.previewSrc).toContain("pic-1");

  // 切到 pic-2：加载被延迟 2s，期间不得空白。
  await page.getByTestId("image-view-next").click();

  // 加载期（点击后立即采样）：旧预览层（pic-1）仍可见，且无占位并排。
  // #3244：切图不再清空显示态，旧预览 img 保持挂载直到新图预解码完成。
  await expect
    .poll(
      async () => {
        const s = await readImgState(page);
        return s.visibleImgCount > 0 || s.placeholderCount > 0;
      },
      { timeout: 3000 },
    )
    .toBe(true);

  const loading = await readImgState(page);
  // 旧帧（pic-1）仍在可见预览层里；不得整页空白、不得有占位与旧帧同框。
  expect(loading.previewSrc).toContain("pic-1");
  expect(loading.placeholderCount).toBe(0);

  await page.screenshot({
    path: path.join(ART, "02-switch-keeps-previous.png"),
  });

  // 就绪后：预览层 src 换成 pic-2、可见、计算 opacity 严格 1、无淡入 transition。
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, { timeout: 8000 })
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

  // 就绪后：占位消失，预览层可见、opacity 1、无淡入。
  await expect(placeholder).toHaveCount(0, { timeout: 8000 });
  const img = page.getByTestId("image-preview-lowres");
  await expect(img).toBeVisible();
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, {
      timeout: 8000,
    })
    .toContain("pic-1");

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
  const img = page.getByTestId("image-preview-lowres");
  await img.waitFor({ timeout: 10000, state: "visible" });
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, {
      timeout: 8000,
    })
    .toContain("pic-1");

  // 切前包装层几何（旧帧 + 旧尺寸的稳定态）。
  const beforeRect = await page.evaluate(() => {
    const box = document.querySelector('[data-testid="image-preview-lowres"]')
      ?.parentElement as HTMLElement;
    const r = box.getBoundingClientRect();
    return { w: r.width, h: r.height };
  });

  await page.getByTestId("image-view-next").click();

  // 加载期：旧预览层（pic-1）仍在，且包装层矩形与切前一致（±2px）——
  // #3244：不收缩、不塌成占位、不被新比例重排成窄条。
  await expect
    .poll(
      async () => {
        const s = await readImgState(page);
        if (!s.previewSrc.includes("pic-1")) return false;
        const r = await page.evaluate(() => {
          const box = document.querySelector(
            '[data-testid="image-preview-lowres"]',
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

  // 就绪后：新图原子替换旧帧（预览层 src 变 pic-2），无离场覆盖层残留。
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, { timeout: 8000 })
    .toContain("pic-2");
  await expect(page.getByTestId("image-preview-previous")).toHaveCount(0, {
    timeout: 3000,
  });
  await expect(img).toBeVisible();
});

test("切图期原图先就绪不提前撤旧预览（预览后到才原子替换）（#3244）", async ({
  page,
}) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    // 预览 URL 也带 p=pic-2 标记，必须先按 preview.png 分流再按文件名分流。
    if (url.includes("preview.png")) {
      if (url.includes("pic-2")) {
        await new Promise((r) => setTimeout(r, 2500));
        await route.fulfill({
          status: 200,
          contentType: "image/png",
          body: pngBody(PNG_TALL),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_A),
      });
      return;
    }
    if (url.includes("pic-2")) {
      // 原图立即就绪（快于预览预解码）。
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_TALL),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_A),
    });
  });

  await openImage(page, "pic-1.png");
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, {
      timeout: 8000,
    })
    .toContain("pic-1");
  const readRect = () =>
    page.evaluate(() => {
      const box = document.querySelector('[data-testid="image-preview-lowres"]')
        ?.parentElement as HTMLElement;
      const r = box.getBoundingClientRect();
      return { w: r.width, h: r.height };
    });
  const beforeRect = await readRect();

  await page.getByTestId("image-view-next").click();

  // 等新原图完成 load（预览仍被延迟 2.5s）。
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const img = document.querySelector(
            '[data-testid="image-preview-img"]',
          ) as HTMLImageElement | null;
          return !!img && img.complete && img.currentSrc.includes("pic-2");
        }),
      { timeout: 1500, intervals: [20] },
    )
    .toBe(true);

  // 原图已就绪但预览未到：旧预览（pic-1）仍可见、包装层旧尺寸未动、无占位。
  const during = await readImgState(page);
  expect(during.previewSrc).toContain("pic-1");
  expect(during.placeholderCount).toBe(0);
  const duringRect = await readRect();
  expect(Math.abs(duringRect.w - beforeRect.w)).toBeLessThanOrEqual(2);
  expect(Math.abs(duringRect.h - beforeRect.h)).toBeLessThanOrEqual(2);

  // 预览预解码完成才原子换新：src 与包装层新比例（1200×2400 → 0.5）同批。
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, { timeout: 8000 })
    .toContain("pic-2");
  await expect
    .poll(
      async () => {
        const r = await readRect();
        return r.h > 0 ? r.w / r.h : 0;
      },
      { timeout: 3000 },
    )
    .toBeLessThan(0.7);
  expect((await readImgState(page)).placeholderCount).toBe(0);
});

test("预览预解码失败回退原图：旧预览保留到原图就绪再原子切换（#3244）", async ({
  page,
}) => {
  await boot(page);
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview.png")) {
      if (url.includes("pic-2")) {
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
        body: pngBody(PNG_A),
      });
      return;
    }
    if (url.includes("pic-2")) {
      await new Promise((r) => setTimeout(r, 1200));
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_TALL),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_A),
    });
  });

  await openImage(page, "pic-1.png");
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, {
      timeout: 8000,
    })
    .toContain("pic-1");

  await page.getByTestId("image-view-next").click();
  // 预览 404 预解码失败 → 等原图（延迟 1.2s）：旧预览 pic-1 仍可见、无占位。
  await page.waitForTimeout(200);
  const during = await readImgState(page);
  expect(during.previewSrc).toContain("pic-1");
  expect(during.placeholderCount).toBe(0);

  // 原图 load 触发回退 swap：新原图可见、尺寸/new 比例（1200×2400 → 0.5）、
  // 旧预览层撤下（previewSrc 空）。
  await expect
    .poll(
      async () =>
        page.evaluate(() => {
          const img = document.querySelector(
            '[data-testid="image-preview-img"]',
          ) as HTMLImageElement | null;
          return (
            !!img &&
            img.complete &&
            img.naturalWidth === 1200 &&
            img.naturalHeight === 2400
          );
        }),
      { timeout: 8000 },
    )
    .toBe(true);
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, { timeout: 3000 })
    .toBe("");
  const after = await readImgState(page);
  expect(after.placeholderCount).toBe(0);
  const afterState = await page.evaluate(() => {
    const img = document.querySelector(
      '[data-testid="image-preview-img"]',
    ) as HTMLImageElement;
    const box = img.parentElement as HTMLElement;
    const r = box.getBoundingClientRect();
    return {
      visibility: getComputedStyle(img).visibility,
      aspect: r.h > 0 ? r.w / r.h : 0,
    };
  });
  expect(afterState.visibility).toBe("visible");
  expect(afterState.aspect).toBeLessThan(0.7);
});

test("#3248 切图交接层：swap 后旧帧覆盖层存在，新预览 onLoad 后撤下", async ({
  page,
}) => {
  await boot(page);
  // pic-1 立即就绪。pic-2 的预览请求分两次：
  //   第 1 次 = 后台预解码（detached Image），延迟 1.5s 后解码完成触发 swap；
  //   第 2 次起 = swap 后新挂载的可见 <img key={previewSrc}>，延迟 700ms，
  //   让交接层（旧帧覆盖层）在断言窗口内可见，直到新 <img> onLoad 才撤下。
  let pic2PreviewHits = 0;
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview.png")) {
      if (url.includes("pic-2")) {
        pic2PreviewHits += 1;
        await new Promise((r) =>
          setTimeout(r, pic2PreviewHits === 1 ? 1500 : 700),
        );
        await route.fulfill({
          status: 200,
          contentType: "image/png",
          body: pngBody(PNG_B),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_A),
      });
      return;
    }
    if (url.includes("pic-2")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_B),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_A),
    });
  });

  await openImage(page, "pic-1.png");
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, { timeout: 8000 })
    .toContain("pic-1");

  const outgoing = page.getByTestId("image-preview-outgoing");
  // #3271：交接层从切图开始即存在（不再等 swap）——点击下一张的下一帧即应
  // 带旧 src（pic-1），覆盖「切图瞬间旧帧 → 新帧」的整个窗口。
  await page.getByTestId("image-view-next").click();
  await expect(outgoing).toHaveCount(1, { timeout: 3000 });
  expect(await outgoing.getAttribute("src")).toContain("pic-1");

  // swap 后（旧预览 img 已随 key 重挂消失）交接层仍在，直到新预览 onLoad。
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, {
      timeout: 8000,
      intervals: [50],
    })
    .toContain("pic-2");
  await expect(outgoing).toHaveCount(1, { timeout: 3000 });
  expect(await outgoing.getAttribute("src")).toContain("pic-1");

  // 新预览 <img> onLoad 后交接层撤下。
  await expect(outgoing).toHaveCount(0, { timeout: 5000 });
});

// #3271：原图层显示（无预览，mock 按路径返回 null）切图时，交接层必须从切图
// 开始就存在并带旧图 src——旧实现只在「预览 swap」时设交接层，原图层显示时
// 旧帧随 key 重挂即消失，新原图未解码完露黑（真机「先黑再亮」根因之一）。
test("#3271 原图层显示切图：交接层从切图开始覆盖整个加载窗口", async ({
  page,
}) => {
  await boot(page);
  // pic-1 无预览（走原图层显示）；pic-2 有预览但延迟 1.5s。
  // boot 已 goto，故用 evaluate 注入（addInitScript 只对下次导航生效）。
  await page.evaluate(() => {
    (
      window as unknown as Record<string, unknown>
    ).__biaoyue_image_preview_null_for__ = ["/Users/test/pic-1.png"];
  });
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview.png")) {
      if (url.includes("pic-2")) {
        await new Promise((r) => setTimeout(r, 1500));
        await route.fulfill({
          status: 200,
          contentType: "image/png",
          body: pngBody(PNG_B),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_A),
      });
      return;
    }
    if (url.includes("pic-2")) {
      await new Promise((r) => setTimeout(r, 1500));
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_B),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_A),
    });
  });

  await openImage(page, "pic-1.png");
  // pic-1 走原图层：预览层不得存在，原图层可见（swap 完成后）。
  await expect(page.getByTestId("image-preview-img")).toBeVisible({
    timeout: 8000,
  });
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, { timeout: 8000 })
    .toBe("");

  const outgoing = page.getByTestId("image-preview-outgoing");
  await page.getByTestId("image-view-next").click();
  // 切图开始即存在，带旧图（pic-1 原图）src。
  await expect(outgoing).toHaveCount(1, { timeout: 3000 });
  expect(await outgoing.getAttribute("src")).toContain("pic-1");

  // 加载窗口内（新预览延迟 1.5s）交接层持续存在，不露空白帧。
  await page.waitForTimeout(800);
  await expect(outgoing).toHaveCount(1);
  expect(await outgoing.getAttribute("src")).toContain("pic-1");

  // 新预览就绪后撤下。
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, { timeout: 8000 })
    .toContain("pic-2");
  await expect(outgoing).toHaveCount(0, { timeout: 5000 });
});

// #3271：反向——预览层显示切到「无预览」图（回退原图层）：交接层覆盖到新原图
// load 完成，不再因 wasVisible=false 而缺失。
test("#3271 预览切到无预览图：交接层覆盖到新原图 load", async ({ page }) => {
  await boot(page);
  // pic-2 无预览（回退原图层，延迟 1.5s 才 load 完）。
  // boot 已 goto，故用 evaluate 注入（addInitScript 只对下次导航生效）。
  await page.evaluate(() => {
    (
      window as unknown as Record<string, unknown>
    ).__biaoyue_image_preview_null_for__ = ["/Users/test/pic-2.png"];
  });
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("preview.png")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_A),
      });
      return;
    }
    if (url.includes("pic-2")) {
      await new Promise((r) => setTimeout(r, 1500));
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_B),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_A),
    });
  });

  await openImage(page, "pic-1.png");
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, { timeout: 8000 })
    .toContain("pic-1");

  const outgoing = page.getByTestId("image-preview-outgoing");
  await page.getByTestId("image-view-next").click();
  // 切图开始即存在，带旧预览（pic-1）src。
  await expect(outgoing).toHaveCount(1, { timeout: 3000 });
  expect(await outgoing.getAttribute("src")).toContain("pic-1");

  // 新原图 load 完成（1.5s）前交接层持续存在。
  await page.waitForTimeout(800);
  await expect(outgoing).toHaveCount(1);

  // 新原图 load 后撤下。
  await expect(outgoing).toHaveCount(0, { timeout: 5000 });
  await expect(page.getByTestId("image-preview-img")).toBeVisible();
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
    .poll(async () => (await readImgState(page)).previewSrc, {
      timeout: 8000,
    })
    .toContain("pic-1");

  await page.getByTestId("image-view-next").click();

  // 失败后：占位不得永久残留（既有错误/回退路径接管）；离场覆盖层已移除，
  // 旧预览层在错误态被清掉（#3244 回退 swap：原图 404 → fullFailed → 旧帧撤下）。
  await expect(page.getByTestId("image-preview-placeholder")).toHaveCount(0, {
    timeout: 8000,
  });
  await expect(page.getByTestId("image-preview-previous")).toHaveCount(0, {
    timeout: 3000,
  });
  // #3244：预览与原图都失败（终态）→ 撤下保留的旧预览，既有错误块接管。
  await expect(page.getByTestId("image-preview-error")).toBeVisible({
    timeout: 8000,
  });
  await page.screenshot({ path: path.join(ART, "04-error-fallback.png") });
});

// #3277：交接层必须是「整屏不透明底 + 旧内容视觉盒」——不透明底挡住新内容，
// 旧帧矩形与切换瞬间旧内容的视口矩形一致（含缩放/滚动/旋转），否则新图会从
// 旁边/底下透出（真机 epoch 10「两张图同框」）。
test("#3277 交接层为不透明整屏覆盖且旧帧矩形与旧内容视觉盒一致", async ({
  page,
}) => {
  await boot(page);
  // pic-2 的预览与原图都延迟 2s：切图后交接层有稳定窗口可测。
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("pic-2")) {
      await new Promise((r) => setTimeout(r, 2000));
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_B),
      });
      return;
    }
    if (url.includes("preview.png") || url.includes("pic-1")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_A),
      });
      return;
    }
    await route.continue();
  });

  await openImage(page, "pic-1.png");
  await expect
    .poll(async () => (await readImgState(page)).previewSrc, { timeout: 8000 })
    .toContain("pic-1");
  await expect(page.getByTestId("image-preview-outgoing")).toHaveCount(0);

  // 切换前记录旧内容（content 层，含 transform）的视口矩形。
  const before = await page.evaluate(() => {
    const content = document.querySelector(
      '[data-testid="image-preview-content"]',
    ) as HTMLElement;
    const r = content.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });

  await page.getByTestId("image-view-next").click();
  const layer = page.getByTestId("image-preview-outgoing-layer");
  const img = page.getByTestId("image-preview-outgoing");
  await expect(layer).toHaveCount(1, { timeout: 3000 });
  expect(await img.getAttribute("src")).toContain("pic-1");

  // 不透明底：背景 token 解析为非 transparent。
  const bg = await layer.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(bg).not.toBe("rgba(0, 0, 0, 0)");
  expect(bg).not.toBe("transparent");

  // 旧帧矩形 = 切换瞬间旧内容的视口矩形（±2px，取整误差）。
  const rect = await img.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  expect(Math.abs(rect.left - before.left)).toBeLessThan(2);
  expect(Math.abs(rect.top - before.top)).toBeLessThan(2);
  expect(Math.abs(rect.width - before.width)).toBeLessThan(2);
  expect(Math.abs(rect.height - before.height)).toBeLessThan(2);

  // 覆盖层整屏：铺满查看器根。
  const root = await layer.evaluate((el) => {
    const host = el.parentElement as HTMLElement;
    const r = host.getBoundingClientRect();
    const lr = el.getBoundingClientRect();
    return { rootW: r.width, rootH: r.height, layerW: lr.width, layerH: lr.height };
  });
  expect(Math.abs(root.layerW - root.rootW)).toBeLessThan(1);
  expect(Math.abs(root.layerH - root.rootH)).toBeLessThan(1);

  await expect(img).toHaveCount(0, { timeout: 8000 });
});

// #3278：切图预效应帧——path 变化后 DOM commit 先把新原图 <img> 挂进旧尺寸盒、
// 旧原图随 key 重挂卸载；「旧帧冻结为交接层」若在被动 useEffect（绘制后）才做，
// 首帧会露出「新图塞进旧框」/空白（长海报卡在旧宽盒里就是一条竖窄条，解码快慢
// 决定闪不闪 = 真机「时闪时不闪、竖窄条/横条」）。判据：从新原图挂载的首帧起，
// 交接层必须已在位且 src 是旧图；同时图片滚动容器关掉原生滚动锚定（#3278：
// WKWebView 锚定把缩放提交后的滚动拉回旧值 → 跳左上角）。
test("#3278 切图首帧交接层即在位（无预效应帧露新图塞旧盒）", async ({
  page,
}) => {
  await boot(page, { preview: false });
  await page.route(`${PROXY}/**`, async (route) => {
    const url = route.request().url();
    if (url.includes("pic-2")) {
      await route.fulfill({
        status: 200,
        contentType: "image/png",
        body: pngBody(PNG_B),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "image/png",
      body: pngBody(PNG_A),
    });
  });

  await openImage(page, "pic-1.png");
  await expect(page.getByTestId("image-preview-img")).toBeVisible({
    timeout: 8000,
  });
  await expect
    .poll(async () => (await readImgState(page)).naturalWidth, { timeout: 8000 })
    .toBeGreaterThan(0);
  await page.waitForTimeout(100);

  const frames = await page.evaluate(async () => {
    const out: Array<{ out: boolean; outSrc: string | null; fullSrc: string }> =
      [];
    const shot = (): void => {
      const outLayer = document.querySelector(
        '[data-testid="image-preview-outgoing-layer"]',
      );
      const outImg = document.querySelector(
        '[data-testid="image-preview-outgoing"]',
      ) as HTMLImageElement | null;
      const full = document.querySelector(
        '[data-testid="image-preview-img"]',
      ) as HTMLImageElement | null;
      out.push({
        out: !!outLayer,
        outSrc: outImg?.getAttribute("src") ?? null,
        fullSrc: full?.getAttribute("src") ?? "",
      });
    };
    const btn = document.querySelector(
      '[data-testid="image-view-next"]',
    ) as HTMLElement;
    btn.click();
    await new Promise<void>((resolve) => {
      let n = 0;
      const tick = (): void => {
        shot();
        n += 1;
        if (n < 12) {
          requestAnimationFrame(tick);
        } else {
          resolve();
        }
      };
      requestAnimationFrame(tick);
    });
    return out;
  });

  const firstNewFrame = frames.findIndex((f) => f.fullSrc.includes("pic-2"));
  expect(firstNewFrame).toBeGreaterThanOrEqual(0);
  // 新原图挂载的首帧起（含）到采样结束：交接层必须在位（旧实现首帧 out=false）。
  for (let i = firstNewFrame; i < frames.length; i += 1) {
    expect(frames[i].out).toBe(true);
  }
  expect(frames[firstNewFrame].outSrc ?? "").toContain("pic-1");

  // #3278：图片滚动容器显式关掉原生滚动锚定（同 .cm-scroller/#1678）。
  const overflowAnchor = await page
    .getByTestId("image-preview-scroll")
    .evaluate((el) => getComputedStyle(el).overflowAnchor);
  expect(overflowAnchor).toBe("none");
});
