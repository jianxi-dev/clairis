import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

async function openPlayer(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/Users/test/clip.mp4", "", "clip.mp4");
  });
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });
  await page.evaluate(async (b64) => {
    const video = document.querySelector(
      ".art-video-player video",
    ) as HTMLVideoElement;
    video.src = `data:video/mp4;base64,${b64}`;
    await new Promise<void>((resolve) => {
      if (video.readyState >= 1) return resolve();
      video.addEventListener("loadedmetadata", () => resolve(), { once: true });
    });
    video.pause();
  }, TINY_MP4);
}

function playerRect(page: Page) {
  return page.evaluate(() => {
    const player = document.querySelector(".art-video-player") as HTMLElement;
    const rect = player.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    };
  });
}

function hud(page: Page) {
  return page.locator('[data-testid="brightness-indicator"]');
}

const evidenceDir = process.env.EVIDENCE_DIR;

async function shot(page: Page, name: string): Promise<void> {
  if (!evidenceDir) return;
  await page.screenshot({ path: `${evidenceDir}/${name}.png` });
}

test("左半 wheel 调亮度出现亮度浮层，淡出后卸载；右半不出现", async ({
  page,
}) => {
  await openPlayer(page);
  const rect = await playerRect(page);
  const midY = rect.top + rect.height / 2;
  const leftX = rect.left + rect.width * 0.25;
  const rightX = rect.left + rect.width * 0.75;

  expect(await hud(page).count()).toBe(0);

  // 左半：浮层出现且近乎不透明
  await page.mouse.move(leftX, midY);
  await page.mouse.wheel(0, -240);
  await expect(hud(page)).toHaveCount(1);
  await expect
    .poll(async () => {
      const el = hud(page);
      if ((await el.count()) === 0) return 0;
      return Number(
        await el.first().evaluate((n) => getComputedStyle(n).opacity),
      );
    })
    .toBeGreaterThan(0.9);

  // 定位：贴视频画面（$player）左上角，而非窗格/组件根左缘
  const placed = await page.evaluate(() => {
    const hudEl = document.querySelector(
      '[data-testid="brightness-indicator"]',
    ) as HTMLElement;
    const player = document.querySelector(".art-video-player") as HTMLElement;
    const h = hudEl.getBoundingClientRect();
    const p = player.getBoundingClientRect();
    return {
      hudLeft: h.left,
      hudTop: h.top,
      playerLeft: p.left,
      playerTop: p.top,
      dx: h.left - p.left,
      dy: h.top - p.top,
      inside: player.contains(hudEl),
    };
  });
  expect(placed.hudLeft).toBeGreaterThanOrEqual(placed.playerLeft);
  expect(placed.hudTop).toBeGreaterThanOrEqual(placed.playerTop);
  expect(placed.dx).toBeLessThanOrEqual(40);
  expect(placed.dy).toBeLessThanOrEqual(40);
  expect(placed.inside).toBe(true);
  await shot(page, "01-hud-visible");

  // 亮度图标与音量控件图标不同
  const iconD = await page
    .locator('[data-testid="brightness-indicator-icon"] svg path')
    .first()
    .getAttribute("d");
  const volumeD = await page
    .locator(".art-control-volume .art-icon svg path")
    .first()
    .getAttribute("d");
  expect(iconD).toBeTruthy();
  expect(iconD).not.toBe(volumeD);

  // 1000ms 仍可见（不是瞬时闪现），随后淡出并卸载
  await page.waitForTimeout(1000);
  expect(await hud(page).count()).toBe(1);
  await shot(page, "02-hud-faded");
  await expect(hud(page)).toHaveCount(0, { timeout: 4000 });

  // 右半：只调音量，不出现亮度浮层
  await page.mouse.move(rightX, midY);
  await page.mouse.wheel(0, -240);
  await page.waitForTimeout(300);
  expect(await hud(page).count()).toBe(0);
  await shot(page, "03-volume-no-hud");
});

test("touch 双指左半滑动出现亮度浮层", async ({ page }) => {
  await openPlayer(page);
  await page.evaluate(() => {
    const player = document.querySelector(".art-video-player") as HTMLElement;
    const rect = player.getBoundingClientRect();
    const x = rect.left + rect.width * 0.25;
    const y = rect.top + rect.height / 2;
    const touch = (id: number, tx: number, ty: number) =>
      new Touch({ identifier: id, target: player, clientX: tx, clientY: ty });
    const dispatch = (type: string, ty: number): void => {
      player.dispatchEvent(
        new TouchEvent(type, {
          touches:
            type === "touchend" ? [] : [touch(1, x, ty), touch(2, x + 10, ty)],
          bubbles: true,
          cancelable: true,
        }),
      );
    };
    dispatch("touchstart", y);
    dispatch("touchmove", y - 120);
    dispatch("touchend", y - 120);
  });
  await expect(hud(page)).toHaveCount(1);
  await shot(page, "04-touch-hud");
});

test("网页全屏下左半调亮度仍出现亮度浮层", async ({ page }) => {
  await openPlayer(page);
  const base = await playerRect(page);
  await page.mouse.move(base.left + base.width / 2, base.top + base.height / 2);
  await page.locator(".art-control[data-name='fullscreen']").click();
  await expect(page.locator(".art-video-player")).toHaveClass(/fullscreen/);
  const rect = await playerRect(page);
  await page.mouse.move(
    rect.left + rect.width * 0.25,
    rect.top + rect.height / 2,
  );
  await page.mouse.wheel(0, -240);
  await expect(hud(page)).toHaveCount(1);
  const inside = await page.evaluate(() => {
    const hudEl = document.querySelector(
      '[data-testid="brightness-indicator"]',
    ) as HTMLElement;
    const player = document.querySelector(".art-video-player") as HTMLElement;
    return player.contains(hudEl);
  });
  expect(inside).toBe(true);
});
