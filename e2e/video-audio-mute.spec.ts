import { test, expect, type Page } from "@playwright/test";

/**
 * #1945 音频静音闸门（Web Audio 通路）：
 * - 音频元素接入 Web Audio 图后输出只走该图，video.volume/muted 不作用于图输出，
 *   故 setupAudio 在图中插入 GainNode 作总闸（source→analyser→gain→destination）。
 * - 闸门状态反映到容器 dataset：静音=1，取消静音移除属性。
 * - 断言「静音即时、取消恢复、起播不漏音」；真实出声需真机音频复核。
 *
 * 媒体桩与 audio-open.spec.ts 同建模：mock 桥的 media:// 无法解码，
 * 把 HTMLMediaElement 的 play/pause/paused 建成浏览器契约。
 */

const APP_URL = "http://localhost:1424";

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

async function boot(page: Page): Promise<void> {
  await installMediaStub(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__("/tmp/song.mp3", "", "song.mp3");
  });
  await page
    .locator(".art-video-player video")
    .first()
    .waitFor({ state: "attached", timeout: 10000 });
  await page.waitForTimeout(300);
}

/** 闸门 seam：VideoPlayer 容器 div（[data-media-pane] 的首个子 div）。 */
function gate(page: Page): Promise<string | null> {
  return page
    .locator("[data-media-pane] > div > div")
    .first()
    .evaluate((el) => el.getAttribute("data-audio-muted"));
}

function mediaState(page: Page): Promise<{ paused: boolean; muted: boolean }> {
  return page
    .locator(".art-video-player video")
    .first()
    .evaluate((el) => ({
      paused: (el as HTMLVideoElement).paused,
      muted: (el as HTMLVideoElement).muted,
    }));
}

function tabIdOfPath(page: Page, path: string): Promise<string> {
  return page.evaluate((p) => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const tab = Object.values(
      store.getState().tabs as Record<string, any>,
    ).find((t: any) => t.path === p) as any;
    return tab?.id ?? "";
  }, path);
}

async function muteButton(page: Page, path: string) {
  const tabId = await tabIdOfPath(page, path);
  return page.locator(`[data-testid="tab-mute-${tabId}"]`);
}

test("A-1 未静音时闸门开启（无 data-audio-muted）", async ({ page }) => {
  await boot(page);
  expect(await gate(page)).toBeNull();
});

test("A-2 播放中静音：闸门即时归零且不暂停", async ({ page }) => {
  await boot(page);
  await page.locator(".art-video-player").first().click();
  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({
      paused: false,
      muted: false,
    });

  const mute = await muteButton(page, "/tmp/song.mp3");
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => gate(page), { timeout: 2000 }).toBe("1");
  expect(await mediaState(page)).toEqual({ paused: false, muted: true });
});

test("A-3 取消静音：闸门恢复开启", async ({ page }) => {
  await boot(page);
  const mute = await muteButton(page, "/tmp/song.mp3");
  await mute.click();
  await expect.poll(() => gate(page)).toBe("1");

  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => gate(page)).toBeNull();
});

test("A-4 静音态起播：闸门保持归零（无漏音窗口）", async ({ page }) => {
  await boot(page);
  const mute = await muteButton(page, "/tmp/song.mp3");
  await mute.click();
  await expect.poll(() => gate(page)).toBe("1");

  await page.locator(".art-video-player").first().click();
  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({
      paused: false,
      muted: true,
    });
  // 起播后闸门仍为静音（起播路径重应用静音态）
  expect(await gate(page)).toBe("1");
});
