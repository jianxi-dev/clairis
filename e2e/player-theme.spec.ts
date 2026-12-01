import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * #1946 播放器 chrome 跟随应用主题。
 *
 * 判定以计算样式为准：ArtPlayer 默认 chrome 是黑底白字（--art-background-color:#000 /
 * --art-font-color:#fff / 底部渐变硬编码 #000），浅底上是一条黑带。本用例断言：
 * - 播放器底色 / 底栏渐变 / 菜单底 均非纯黑，且随 --app-* token；
 * - 控制条文字 / 图标 = --app-text；
 * - 强调色（进度已播 / 音量指示）= --app-accent；
 * - 切 .dark 后底色明显变暗，且等于暗色 token。
 *
 * 结构事实：.art-bottom 是 inset:0 的全画面层（不能给不透明底，否则遮画面），
 * 黑带来自其 background-image 渐变；实底落在控制条与菜单层。
 */

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

async function openPlayer(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/Users/test/clip.mp4", "", "clip.mp4");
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
  await page.waitForTimeout(300);
}

interface Chrome {
  tokens: { surface: string; bg: string; text: string; accent: string };
  playerBg: string | null;
  bottomBgImage: string | null;
  controlColor: string | null;
  svgColor: string | null;
  menuBg: string | null;
  progressPlayedBg: string | null;
  volumeIndicatorBg: string | null;
}

function readChrome(page: Page): Promise<Chrome> {
  return page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const token = (name: string) => rootStyle.getPropertyValue(name).trim();
    const player = document.querySelector(".art-video-player");
    const bottom = player?.querySelector<HTMLElement>(".art-bottom");
    const control = player?.querySelector<HTMLElement>(
      ".art-controls .art-control",
    );
    const svg = player?.querySelector<HTMLElement>(
      ".art-controls .art-control .art-icon svg",
    );
    const menu = player?.querySelector<HTMLElement>(".art-contextmenus");
    const played = player?.querySelector<HTMLElement>(".art-progress-played");
    const volumeIndicator = player?.querySelector<HTMLElement>(
      ".art-volume-indicator",
    );
    const bgOf = (el: Element | null) =>
      el ? getComputedStyle(el).backgroundColor : null;
    const colorOf = (el: Element | null) =>
      el ? getComputedStyle(el).color : null;
    return {
      tokens: {
        surface: token("--app-surface"),
        bg: token("--app-bg"),
        text: token("--app-text"),
        accent: token("--app-accent"),
      },
      playerBg: bgOf(player),
      bottomBgImage: bottom ? getComputedStyle(bottom).backgroundImage : null,
      controlColor: colorOf(control),
      svgColor: colorOf(svg),
      menuBg: bgOf(menu),
      progressPlayedBg: bgOf(played),
      volumeIndicatorBg: bgOf(volumeIndicator),
    };
  });
}

const isBlack = (rgb: string | null) => rgb === "rgb(0, 0, 0)";

/** hex (#rrggbb) 与 computed rgb()/rgba() 归一化为 [r,g,b]，容差 2。 */
function toRgb(value: string | null): [number, number, number] | null {
  if (!value) return null;
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = value.match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const parts = m[1].split(",").map((x) => parseFloat(x.trim()));
  return [parts[0], parts[1], parts[2]];
}

function sameColor(a: string | null, b: string | null): boolean {
  const ra = toRgb(a);
  const rb = toRgb(b);
  if (!ra || !rb) return false;
  return (
    Math.abs(ra[0] - rb[0]) <= 2 &&
    Math.abs(ra[1] - rb[1]) <= 2 &&
    Math.abs(ra[2] - rb[2]) <= 2
  );
}

const luminance = (rgb: string): number => {
  const c = toRgb(rgb) ?? [0, 0, 0];
  return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
};

test("浅色主题：播放器底/控制条非黑，文字随 app-text，强调色随 app-accent", async ({
  page,
}) => {
  await openPlayer(page);
  const c = await readChrome(page);
  console.log("[player-theme light]", JSON.stringify(c));

  // 播放器底色非纯黑，且 = --app-bg（原为 ArtPlayer #000）
  expect(isBlack(c.playerBg)).toBe(false);
  expect(sameColor(c.playerBg, c.tokens.bg)).toBe(true);
  // 底部渐变起始色非黑（原为 linear-gradient(to top, #000, ...)）
  const gradientStart = (c.bottomBgImage ?? "").match(
    /linear-gradient\(to top,\s*([^),]+)/,
  )?.[1];
  expect(isBlack(gradientStart ?? null)).toBe(false);
  // 控制条文字 / 图标 = --app-text
  expect(sameColor(c.controlColor, c.tokens.text)).toBe(true);
  expect(sameColor(c.svgColor, c.tokens.text)).toBe(true);
  // 菜单底 = --app-surface
  expect(sameColor(c.menuBg, c.tokens.surface)).toBe(true);
  // 强调色：进度已播 / 音量指示 = --app-accent
  expect(sameColor(c.progressPlayedBg, c.tokens.accent)).toBe(true);
  expect(sameColor(c.volumeIndicatorBg, c.tokens.accent)).toBe(true);
});

test("暗色主题：切换 .dark 后底色变暗且随暗色 token", async ({ page }) => {
  await openPlayer(page);
  const light = await readChrome(page);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.waitForTimeout(200);
  const dark = await readChrome(page);
  console.log("[player-theme dark]", JSON.stringify(dark));

  expect(isBlack(dark.playerBg)).toBe(false);
  expect(sameColor(dark.playerBg, dark.tokens.bg)).toBe(true);
  expect(sameColor(dark.controlColor, dark.tokens.text)).toBe(true);
  expect(sameColor(dark.svgColor, dark.tokens.text)).toBe(true);
  expect(sameColor(dark.menuBg, dark.tokens.surface)).toBe(true);
  expect(sameColor(dark.progressPlayedBg, dark.tokens.accent)).toBe(true);
  // 暗色底明显暗于浅色底
  expect(luminance(dark.playerBg!)).toBeLessThan(
    luminance(light.playerBg!) - 40,
  );
});
