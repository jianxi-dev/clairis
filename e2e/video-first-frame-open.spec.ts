import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * #1934 视频打开默认显示首帧（video-player-ux-batch25 / 8.1）：
 * - A-8.1 打开视频（暂停态）：首帧可见，currentTime > 0、paused=true、
 *   readyState >= 2，且不出现 loading spinner。
 *
 * media:// 在 mock 浏览器无处理器，重写为内置 tiny.mp4 的 data URL（真解码），
 * 与 video-first-frame.spec.ts 同建模。
 */

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

async function installRealVideo(page: Page): Promise<void> {
  await page.addInitScript((b64) => {
    const DATA = `data:video/mp4;base64,${b64}`;
    const proto = HTMLMediaElement.prototype as unknown as Record<
      string,
      unknown
    >;
    const desc = Object.getOwnPropertyDescriptor(proto, "src");
    if (!desc?.get || !desc.set) return;
    Object.defineProperty(proto, "src", {
      configurable: true,
      get: desc.get,
      set(this: HTMLMediaElement, value: string) {
        const next =
          typeof value === "string" &&
          (value.startsWith("media://") || value.startsWith("asset:"))
            ? DATA
            : value;
        desc.set?.call(this, next);
      },
    });
    const origSet = proto.setAttribute as (
      this: Element,
      name: string,
      value: string,
    ) => void;
    proto.setAttribute = function (name: string, value: string) {
      if (
        name === "src" &&
        typeof value === "string" &&
        (value.startsWith("media://") || value.startsWith("asset:"))
      ) {
        value = DATA;
      }
      origSet.call(this, name, value);
    } as typeof proto.setAttribute;
  }, TINY_MP4);
}

async function boot(page: Page): Promise<void> {
  await installRealVideo(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__("/tmp/vf/clip.mp4", "", "clip.mp4");
  });
  await page
    .locator(".art-video-player video")
    .first()
    .waitFor({ state: "attached", timeout: 10000 });
}

function state(page: Page): Promise<{
  paused: boolean;
  currentTime: number;
  readyState: number;
  loading: boolean;
}> {
  return page
    .locator(".art-video-player video")
    .first()
    .evaluate((el) => {
      const v = el as HTMLVideoElement;
      const player = v.closest(".art-video-player") as HTMLElement | null;
      return {
        paused: v.paused,
        currentTime: v.currentTime,
        readyState: v.readyState,
        loading: player?.classList.contains("art-loading-show") ?? false,
      };
    });
}

test("A-8.1 打开视频首帧可见且保持暂停、无 loading", async ({ page }) => {
  await boot(page);

  await expect
    .poll(async () => (await state(page)).readyState, { timeout: 8000 })
    .toBeGreaterThanOrEqual(2);

  const st = await state(page);
  expect(st.paused).toBe(true);
  expect(st.currentTime).toBeGreaterThan(0);
  expect(st.loading).toBe(false);
  // #1518/#1550 配方：preload=auto 先缓冲，暂停态 seek 0.1 才可绘帧。
  expect(
    await page
      .locator(".art-video-player video")
      .first()
      .getAttribute("preload"),
  ).toBe("auto");
});

test("A-8.1 等待 500ms 后首帧仍在（未被复位/黑屏）", async ({ page }) => {
  await boot(page);
  await expect
    .poll(async () => (await state(page)).readyState, { timeout: 8000 })
    .toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(500);

  const st = await state(page);
  expect(st.paused).toBe(true);
  expect(st.currentTime).toBeGreaterThan(0);
  expect(st.loading).toBe(false);
});
