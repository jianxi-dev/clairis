import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * #1910 亮度提示去图标并与音量提示同构。
 *
 * 锚点（openspec/changes/video-playlist-feedback/anchors.md）：
 * - A-5.1 亮度 HUD 内图标元素数量严格等于 0
 * - A-5.2 HUD 字体与内边距计算样式与音量提示（ArtPlayer notice）一致
 *
 * 「音量提示」= ArtPlayer 原生 notice（`art.notice.show` 走 `.art-notice-inner`），
 * 无图标纯文本；亮度 HUD 现与之同构。断言走计算样式 + 真实滚轮/双指触发路径，
 * 不断言「元素存在」。
 */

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

/** 触发音量提示（ArtPlayer notice）：切换循环模式即写 art.notice.show。 */
async function showVolumeNotice(page: Page): Promise<void> {
  await page.locator(".art-control[data-name='loop']").click();
  await expect(page.locator(".art-notice")).toContainText("循环");
}

/** 读亮度 HUD 与音量提示（notice 内层）的计算样式，供同构断言。 */
function readStyles(page: Page) {
  return page.evaluate(() => {
    const hudEl = document.querySelector(
      '[data-testid="brightness-indicator"]',
    ) as HTMLElement | null;
    const noticeEl = document.querySelector(
      ".art-notice .art-notice-inner",
    ) as HTMLElement | null;
    const pick = (el: HTMLElement | null) => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        fontSize: cs.fontSize,
        paddingTop: cs.paddingTop,
        paddingRight: cs.paddingRight,
        paddingBottom: cs.paddingBottom,
        paddingLeft: cs.paddingLeft,
        lineHeight: cs.lineHeight,
        borderRadius: cs.borderRadius,
        background: cs.backgroundColor,
        iconCount: el.querySelectorAll("svg, .art-icon, [data-icon]").length,
        text: el.textContent ?? "",
      };
    };
    return { hud: pick(hudEl), notice: pick(noticeEl) };
  });
}

test("左半 wheel 调亮度出现亮度浮层（纯文本无图标、与音量提示同构），淡出后卸载；右半不出现", async ({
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
  await shot(page, "01-brightness-no-icon");

  // A-5.1：HUD 内图标元素严格为 0；百分比文本非空
  const hudOnly = await page.evaluate(() => {
    const el = document.querySelector(
      '[data-testid="brightness-indicator"]',
    ) as HTMLElement;
    return {
      iconCount: el.querySelectorAll("svg, .art-icon, [data-icon]").length,
      text: (el.textContent ?? "").trim(),
    };
  });
  expect(hudOnly.iconCount).toBe(0);
  expect(hudOnly.text).toMatch(/亮度\s*\d+%/);
  await shot(page, "02-text-percent-only");

  // A-5.2：字体/内边距与音量提示（ArtPlayer notice 内层）同构
  await showVolumeNotice(page);
  const styles = await readStyles(page);
  expect(styles.hud).not.toBeNull();
  expect(styles.notice).not.toBeNull();
  expect(styles.hud!.fontSize).toBe(styles.notice!.fontSize);
  expect(styles.hud!.paddingTop).toBe(styles.notice!.paddingTop);
  expect(styles.hud!.paddingRight).toBe(styles.notice!.paddingRight);
  expect(styles.hud!.paddingBottom).toBe(styles.notice!.paddingBottom);
  expect(styles.hud!.paddingLeft).toBe(styles.notice!.paddingLeft);
  await shot(page, "03-volume-parity");

  // 1000ms 仍可见（不是瞬时闪现），随后淡出并卸载
  await page.waitForTimeout(1000);
  expect(await hud(page).count()).toBe(1);
  await shot(page, "04-fade-out");
  await expect(hud(page)).toHaveCount(0, { timeout: 4000 });

  // 右半：只调音量，不出现亮度浮层
  await page.mouse.move(rightX, midY);
  await page.mouse.wheel(0, -240);
  await page.waitForTimeout(300);
  expect(await hud(page).count()).toBe(0);
});

test("touch 双指左半滑动出现亮度浮层（无图标）", async ({ page }) => {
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
  const iconCount = await page.evaluate(
    () =>
      (
        document.querySelector(
          '[data-testid="brightness-indicator"]',
        ) as HTMLElement
      ).querySelectorAll("svg, .art-icon, [data-icon]").length,
  );
  expect(iconCount).toBe(0);
});

test("网页全屏下左半调亮度仍出现亮度浮层（无图标）", async ({ page }) => {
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
  const iconCount = await page.evaluate(
    () =>
      (
        document.querySelector(
          '[data-testid="brightness-indicator"]',
        ) as HTMLElement
      ).querySelectorAll("svg, .art-icon, [data-icon]").length,
  );
  expect(iconCount).toBe(0);
});
