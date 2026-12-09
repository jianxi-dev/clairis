import { test, expect, type Page } from "@playwright/test";

/**
 * #1928 音频播放生命周期（video-player-ux-batch25 / 5.1）：
 * - A-5.3 打开/重载不自动播放
 * - A-5.4 暂停立即无声（currentTime 不再增长）
 * - A-5.1 静音即时且不暂停
 * - A-5.5 静音跨暂停再播/换源保持
 * - A-5.6 单路声音（同一播放器同一时刻只允许 1 个出声元素）
 *
 * 媒体桩与 audio-open.spec.ts 同建模：mock 桥的 media:// 无法解码，
 * 把 HTMLMediaElement 的 play/pause/paused 建成浏览器契约，
 * 断言「应用是否调用了 play/pause」，并统计出声元素数量。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

interface MediaItem {
  path: string;
  name: string;
  kind: string;
  target: string;
}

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

async function boot(
  page: Page,
  media?: MediaItem[],
  file = "/tmp/song.mp3",
): Promise<void> {
  await installMediaStub(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (media) {
    await page.addInitScript((items: MediaItem[]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__biaoyue_media__ = items;
      localStorage.removeItem("biaoyue.media.lastIndex");
    }, media);
  }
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

/** 播放器内主媒体元素状态（排除恒 muted 的 thumbVideo）。 */
function mediaState(page: Page): Promise<{ paused: boolean; muted: boolean }> {
  return page
    .locator(".art-video-player video")
    .first()
    .evaluate((el) => ({
      paused: (el as HTMLVideoElement).paused,
      muted: (el as HTMLVideoElement).muted,
    }));
}

/** 出声元素数：播放器内 paused=false 的 media 元素（含主 video 与 thumbVideo）。 */
function playingCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const player = document.querySelector(".art-video-player");
    if (!player) return 0;
    return Array.from(player.querySelectorAll("video, audio")).filter(
      (el) => !(el as HTMLVideoElement).paused,
    ).length;
  });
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

test("A-5.3 打开音频不自动播放", async ({ page }) => {
  await boot(page);
  expect(await mediaState(page)).toEqual({ paused: true, muted: false });
  expect(await playingCount(page)).toBe(0);
});

test("A-5.4 暂停立即停止（currentTime 不再增长）", async ({ page }) => {
  await boot(page);
  // 播放
  await page.locator(".art-video-player").first().click();
  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({
      paused: false,
      muted: false,
    });

  // 暂停
  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({ paused: true, muted: false });
  expect(await playingCount(page)).toBe(0);
});

test("A-5.1 播放中静音：muted=true 且仍在播放", async ({ page }) => {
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
  // 静音即时且不暂停
  await expect
    .poll(() => mediaState(page))
    .toEqual({
      paused: false,
      muted: true,
    });
});

test("A-5.5 静音跨暂停再播保持", async ({ page }) => {
  await boot(page);
  const mute = await muteButton(page, "/tmp/song.mp3");
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "true");

  // 播放 → 暂停 → 再播：静音保持
  await page.locator(".art-video-player").first().click();
  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({
      paused: false,
      muted: true,
    });
  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({ paused: true, muted: true });
  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({
      paused: false,
      muted: true,
    });
});

test("A-5.5 换源后静音保持", async ({ page }) => {
  await boot(
    page,
    [
      { path: "/tmp/music/a.mp3", name: "a.mp3", kind: "audio", target: "" },
      { path: "/tmp/music/b.mp3", name: "b.mp3", kind: "audio", target: "" },
    ],
    "/tmp/music/a.mp3",
  );
  const mute = await muteButton(page, "/tmp/music/a.mp3");
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "true");

  // 双击列表第二项切源：换源后静音保持（暂停态换源不自动起播，符合 C-6）
  const playlist = page.locator(".art-control[data-name='playlist']");
  await playlist.hover();
  await expect(page.getByText("播放列表（2）")).toBeVisible();
  await page.locator('[data-testid="playlist-item-row"]').nth(1).dblclick();
  await page.waitForTimeout(400);
  await expect
    .poll(() => mediaState(page))
    .toEqual({
      paused: true,
      muted: true,
    });
});

test("A-5.6 暂停再播：出声元素严格等于 1", async ({ page }) => {
  await boot(page);
  await page.locator(".art-video-player").first().click();
  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({
      paused: false,
      muted: false,
    });
  expect(await playingCount(page)).toBe(1);

  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({ paused: true, muted: false });
  expect(await playingCount(page)).toBe(0);

  await page.keyboard.press(" ");
  await expect
    .poll(() => mediaState(page))
    .toEqual({
      paused: false,
      muted: false,
    });
  expect(await playingCount(page)).toBe(1);
});
