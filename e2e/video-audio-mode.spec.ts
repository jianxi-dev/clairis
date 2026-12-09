import { test, expect, type Page } from "@playwright/test";

/**
 * #1926 音频模式去画面（video-player-ux-batch25 / 3.1）：
 * - A-3.1 音频模式海报/图像层不可见（poster 为空），频谱 canvas 存在
 * - A-3.2 音频模式无 fullscreen 控件；视频模式仍有 fullscreen 与画面
 *
 * 媒体桩与 video-audio-lifecycle.spec.ts 同建模：mock 桥的 media:// 无法解码，
 * 把 HTMLMediaElement 的 play/pause/paused 建成浏览器契约。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function installMediaStub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__playCalls = 0;
    HTMLMediaElement.prototype.play = function play() {
      w.__playCalls = (w.__playCalls as number) + 1;
      (this as unknown as Record<string, unknown>).__playing = true;
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function pause() {
      (this as unknown as Record<string, unknown>).__playing = false;
      this.dispatchEvent(new Event("pause"));
    };
    Object.defineProperty(HTMLMediaElement.prototype, "paused", {
      configurable: true,
      get(this: HTMLMediaElement) {
        return !(this as unknown as Record<string, unknown>).__playing;
      },
    });
  });
}

async function boot(page: Page, file: string): Promise<void> {
  await installMediaStub(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((p) => {
    window.__biaoyue_openFile__(p, "", p.split("/").pop() ?? p);
  }, file);
  await page
    .locator(".art-video-player video")
    .first()
    .waitFor({ state: "attached", timeout: 10000 });
  await page.waitForTimeout(300);
}

function posterHasImage(page: Page): Promise<boolean> {
  return page
    .locator(".art-video-player .art-poster")
    .first()
    .evaluate((el) => {
      const bg = getComputedStyle(el).backgroundImage;
      return bg !== "none" && !bg.includes('url("")');
    });
}

function controlVisible(
  page: Page,
  name: string,
): Promise<{ count: number; visible: boolean }> {
  return page
    .locator(`.art-video-player .art-control[data-name='${name}']`)
    .first()
    .evaluate((el) => {
      const node = el as HTMLElement;
      return {
        count: 1,
        visible:
          node.style.display !== "none" &&
          getComputedStyle(node).display !== "none",
      };
    })
    .catch(() => ({ count: 0, visible: false }));
}

test("A-3.1 音频模式无海报画面层，频谱 canvas 存在", async ({ page }) => {
  await boot(page, "/tmp/song.mp3");

  expect(await posterHasImage(page)).toBe(false);

  const canvas = page.locator("[data-media-pane] canvas").first();
  await expect(canvas).toHaveCount(1);
  await expect(canvas).toBeVisible();
});

test("A-3.2 音频模式无 fullscreen / rotate 控件", async ({ page }) => {
  await boot(page, "/tmp/song.mp3");

  expect(await controlVisible(page, "fullscreen")).toEqual({
    count: 1,
    visible: false,
  });
  expect(await controlVisible(page, "rotate")).toEqual({
    count: 1,
    visible: false,
  });
});

test("A-3.2 视频模式仍有 fullscreen 控件与海报层", async ({ page }) => {
  await boot(page, "/tmp/movies/ep1.mp4");

  expect(await controlVisible(page, "fullscreen")).toEqual({
    count: 1,
    visible: true,
  });
  expect(await controlVisible(page, "rotate")).toEqual({
    count: 1,
    visible: true,
  });
  expect(await posterHasImage(page)).toBe(false);
});
