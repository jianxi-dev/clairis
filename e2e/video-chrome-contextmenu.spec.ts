import { test, expect, type Page } from "@playwright/test";

/**
 * #1929 控制区右键（video-player-ux-batch25 / 6.1）：
 * - A-6.1 控制条按钮右键：contextmenu 被 preventDefault，播放态不变
 * - A-6.2 画面区右键：仍切换播放/暂停（既有行为不回归）
 *
 * 媒体桩与 video-click-model.spec.ts 同建模：mock 桥的 media:// 无法解码，
 * 把 HTMLMediaElement 的 play/pause/paused 建成浏览器契约。
 */

async function installMediaStub(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, any>;
    w.__playCalls = 0;
    HTMLMediaElement.prototype.play = function play() {
      w.__playCalls += 1;
      (this as unknown as Record<string, any>).__playing = true;
      this.dispatchEvent(new Event("play"));
      return Promise.resolve();
    };
    HTMLMediaElement.prototype.pause = function pause() {
      (this as unknown as Record<string, any>).__playing = false;
      this.dispatchEvent(new Event("pause"));
    };
    Object.defineProperty(HTMLMediaElement.prototype, "paused", {
      configurable: true,
      get(this: HTMLMediaElement) {
        return !(this as unknown as Record<string, any>).__playing;
      },
    });
  });
}

async function boot(page: Page): Promise<void> {
  await installMediaStub(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__("/tmp/movies/ep1.mp4", "", "ep1.mp4");
  });
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);
}

function paused(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const v = document.querySelector(
      ".art-video-player video",
    ) as HTMLVideoElement | null;
    return v ? v.paused : true;
  });
}

/** 在指定元素中心派发 contextmenu，回传 defaultPrevented。 */
function dispatchContextMenu(page: Page, selector: string): Promise<boolean> {
  return page
    .locator(selector)
    .first()
    .evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const ev = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + rect.width / 2,
        clientY: rect.height / 2,
        button: 2,
      });
      return !el.dispatchEvent(ev);
    });
}

test("A-6.1 控制条按钮右键：默认被阻止且播放态不变", async ({ page }) => {
  await boot(page);
  expect(await paused(page)).toBe(true);

  const prevented = await dispatchContextMenu(
    page,
    ".art-control[data-name='loop']",
  );
  expect(prevented).toBe(true);
  expect(await paused(page)).toBe(true);

  const preventedFullscreen = await dispatchContextMenu(
    page,
    ".art-control[data-name='fullscreen']",
  );
  expect(preventedFullscreen).toBe(true);
  expect(await paused(page)).toBe(true);
});

test("A-6.1 进度条区右键：默认被阻止且播放态不变", async ({ page }) => {
  await boot(page);

  const prevented = await dispatchContextMenu(page, ".art-progress");
  expect(prevented).toBe(true);
  expect(await paused(page)).toBe(true);
});

test("A-6.2 画面区右键仍切播放/暂停", async ({ page }) => {
  await boot(page);
  expect(await paused(page)).toBe(true);

  const player = page.locator(".art-video-player").first();
  const box = (await player.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  await page.mouse.click(cx, cy, { button: "right" });
  await expect.poll(() => paused(page), { timeout: 5000 }).toBe(false);

  await page.mouse.click(cx, cy, { button: "right" });
  await expect.poll(() => paused(page), { timeout: 5000 }).toBe(true);
});
