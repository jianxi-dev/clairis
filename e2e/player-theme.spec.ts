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

const EVIDENCE_DIR = process.env.EVIDENCE_DIR;
async function shot(page: Page, name: string): Promise<void> {
  if (EVIDENCE_DIR) {
    await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) });
  }
}

async function openPlayer(
  page: Page,
  opts: { mediaTheme?: "follow" } = {},
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (opts.mediaTheme) {
    // 真实配置加载路径：load_config 返回 follow，应用按配置归一化后进媒体表面。
    await page.addInitScript((theme) => {
      const w = window as unknown as {
        __TAURI_INTERNALS__?: {
          invoke?: (cmd: string, args?: unknown) => Promise<unknown>;
        };
      };
      const internals = w.__TAURI_INTERNALS__;
      if (!internals || typeof internals.invoke !== "function") return;
      const orig = internals.invoke;
      internals.invoke = async (cmd, args) => {
        const res = await orig(cmd, args);
        if (cmd === "load_config" && res && typeof res === "object") {
          return { ...(res as Record<string, unknown>), mediaTheme: theme };
        }
        return res;
      };
    }, opts.mediaTheme);
  }
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_media__ = [
      {
        path: "/tmp/movies/ep1.mp4",
        name: "ep1.mp4",
        kind: "video",
        target: "ep1",
      },
      {
        path: "/tmp/movies/ep2.mp4",
        name: "ep2.mp4",
        kind: "video",
        target: "ep2",
      },
    ];
  });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/movies/ep1.mp4", "", "ep1.mp4");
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

const isBlack = (rgb: string | null) => {
  const c = toRgb(rgb);
  return !!c && c[0] === 0 && c[1] === 0 && c[2] === 0;
};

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

test("浅色主题 + 默认配置：播放器固定暗色（#1973）", async ({ page }) => {
  await openPlayer(page, {});
  const c = await readChrome(page);
  console.log("[player-theme dark-default]", JSON.stringify(c));

  // 播放器底色 = 暗色 --app-bg（#131316），不是浅色底
  expect(sameColor(c.playerBg, "#131316")).toBe(true);
  // 控制条文字 = 暗色 --app-text（#d8dade）
  expect(sameColor(c.controlColor, "#d8dade")).toBe(true);
  await shot(page, "default-dark");

  // body 浮层同源：倍速菜单底色 = 暗色 --app-surface（#1a1b1e）
  await page.locator(".art-control[data-name='rate']").click();
  await expect(page.locator(".rate-menu")).toBeVisible();
  const rateMenuBg = await page.evaluate(
    () =>
      getComputedStyle(document.querySelector(".rate-menu")!).backgroundColor,
  );
  console.log("[player-theme dark-default rate]", rateMenuBg);
  expect(sameColor(rateMenuBg, "#1a1b1e")).toBe(true);
  await shot(page, "default-dark-menu");
});

test("浅色主题：播放器底/控制条非黑，文字随 app-text，强调色随 app-accent", async ({
  page,
}) => {
  await openPlayer(page, { mediaTheme: "follow" });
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
  await openPlayer(page, { mediaTheme: "follow" });
  const light = await readChrome(page);
  await shot(page, "follow-light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.waitForTimeout(200);
  const dark = await readChrome(page);
  await shot(page, "follow-dark-app");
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

/** 浮层（自研 popover + Artplayer 原生浮层）计算色。 */
interface PopoverChrome {
  tokens: {
    surface: string;
    text: string;
    text2: string;
    accentSoft: string;
    sunken: string;
    bg: string;
  };
  rateMenuBg: string | null;
  rateMenuColor: string | null;
  rateActiveBg: string | null;
  playlistBg: string | null;
  playlistColor: string | null;
  playlistSelectedBg: string | null;
  playlistCurrentBg: string | null;
  hintsBg: string | null;
  hintsColor: string | null;
  visualBg: string | null;
  subtitleBg: string | null;
  subtitleColor: string | null;
  artInfoBg: string | null;
  artInfoColor: string | null;
  artSelectorBg: string | null;
  artContextmenuBg: string | null;
  artContextmenuColor: string | null;
  artSettingsBg: string | null;
  artSettingsColor: string | null;
  artProgressTipBg: string | null;
  artThumbnailsBg: string | null;
  artVolumeInnerBg: string | null;
  artNoticeInnerBg: string | null;
}

function readPopovers(page: Page): Promise<PopoverChrome> {
  return page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const token = (name: string) => rootStyle.getPropertyValue(name).trim();
    const player = document.querySelector(".art-video-player");
    const bgOf = (el: Element | null) =>
      el ? getComputedStyle(el).backgroundColor : null;
    const colorOf = (el: Element | null) =>
      el ? getComputedStyle(el).color : null;
    const inPlayer = (sel: string) =>
      player?.querySelector<HTMLElement>(sel) ?? null;
    return {
      tokens: {
        surface: token("--app-surface"),
        text: token("--app-text"),
        text2: token("--app-text-2"),
        accentSoft: token("--app-accent-soft"),
        sunken: token("--app-sunken"),
        bg: token("--app-bg"),
      },
      rateMenuBg: bgOf(document.querySelector(".rate-menu")),
      rateMenuColor: colorOf(document.querySelector(".rate-menu")),
      rateActiveBg: bgOf(
        document.querySelector(".rate-menu-item[aria-checked='true']"),
      ),
      playlistBg: bgOf(
        document.querySelector("[data-testid='playlist-panel']"),
      ),
      playlistColor: colorOf(
        document.querySelector("[data-testid='playlist-item-name']"),
      ),
      playlistSelectedBg: bgOf(
        document.querySelector(
          "[data-testid='playlist-item-row'][data-selected='true']",
        ),
      ),
      playlistCurrentBg: bgOf(
        document.querySelector("[data-testid='playlist-item-row']"),
      ),
      hintsBg: bgOf(document.querySelector("[data-testid='hints-panel']")),
      hintsColor: colorOf(
        document.querySelector("[data-testid='hints-panel']"),
      ),
      visualBg: bgOf(document.querySelector("[data-testid='visual-panel']")),
      subtitleBg: bgOf(
        document.querySelector("[data-testid='subtitle-panel']"),
      ),
      subtitleColor: colorOf(
        document.querySelector("[data-testid='subtitle-panel']"),
      ),
      artInfoBg: bgOf(inPlayer(".art-info")),
      artInfoColor: colorOf(inPlayer(".art-info")),
      artSelectorBg: bgOf(inPlayer(".art-selector-list")),
      artContextmenuBg: bgOf(inPlayer(".art-contextmenus")),
      artContextmenuColor: colorOf(inPlayer(".art-contextmenu")),
      artSettingsBg: bgOf(inPlayer(".art-settings")),
      artSettingsColor: colorOf(inPlayer(".art-settings")),
      artProgressTipBg: bgOf(inPlayer(".art-progress-tip")),
      artThumbnailsBg: bgOf(inPlayer(".art-control-thumbnails")),
      artVolumeInnerBg: bgOf(inPlayer(".art-volume-inner")),
      artNoticeInnerBg: bgOf(inPlayer(".art-notice-inner")),
    };
  });
}

test("浅色主题：自研浮层与 Artplayer 浮层底色随 app-surface，文字随 app-text", async ({
  page,
}) => {
  await openPlayer(page, { mediaTheme: "follow" });

  // 倍速菜单（单独打开读取，避免浮层互相关闭）
  await page.locator(".art-control[data-name='rate']").click();
  await expect(page.locator(".rate-menu")).toBeVisible();
  const rate = await readPopovers(page);
  console.log("[player-theme popovers rate]", JSON.stringify(rate));
  expect(isBlack(rate.rateMenuBg)).toBe(false);
  expect(sameColor(rate.rateMenuBg, rate.tokens.surface)).toBe(true);
  expect(sameColor(rate.rateMenuColor, rate.tokens.text)).toBe(true);
  expect(sameColor(rate.rateActiveBg, rate.tokens.accentSoft)).toBe(true);

  // 播放列表
  await page.locator(".art-control[data-name='playlist']").click();
  await expect(page.getByTestId("playlist-item-name").first()).toBeVisible();
  const playlist = await readPopovers(page);
  console.log("[player-theme popovers playlist]", JSON.stringify(playlist));
  expect(isBlack(playlist.playlistBg)).toBe(false);
  expect(sameColor(playlist.playlistBg, playlist.tokens.surface)).toBe(true);
  expect(sameColor(playlist.playlistColor, playlist.tokens.text)).toBe(true);
  // 选中行（当前播放项）= --app-accent-soft
  expect(
    sameColor(playlist.playlistCurrentBg, playlist.tokens.accentSoft),
  ).toBe(true);

  // 快捷键 hints
  await page.locator(".art-control[data-name='hints']").click();
  await expect(page.getByTestId("hints-panel")).toBeVisible();
  const hints = await readPopovers(page);
  console.log("[player-theme popovers hints]", JSON.stringify(hints));
  expect(isBlack(hints.hintsBg)).toBe(false);
  expect(sameColor(hints.hintsBg, hints.tokens.surface)).toBe(true);
  expect(sameColor(hints.hintsColor, hints.tokens.text)).toBe(true);

  // 视觉面板
  await page.locator(".art-control[data-name='visual']").click();
  await expect(page.getByTestId("visual-panel")).toBeVisible();
  const visual = await readPopovers(page);
  console.log("[player-theme popovers visual]", JSON.stringify(visual));
  expect(isBlack(visual.visualBg)).toBe(false);
  expect(sameColor(visual.visualBg, visual.tokens.surface)).toBe(true);

  await page.locator(".art-control[data-name='subtitle']").click();
  await expect(page.getByTestId("subtitle-panel")).toBeVisible();
  const subtitle = await readPopovers(page);
  console.log("[player-theme popovers subtitle]", JSON.stringify(subtitle));
  expect(isBlack(subtitle.subtitleBg)).toBe(false);
  expect(sameColor(subtitle.subtitleBg, subtitle.tokens.surface)).toBe(true);
  expect(sameColor(subtitle.subtitleColor, subtitle.tokens.text)).toBe(true);

  await page.locator(".art-control[data-name='playlist']").click();
  await expect(page.getByTestId("playlist-panel")).toBeVisible();
  await page.locator("[data-testid='playlist-item-row']").nth(1).click();
  await page.waitForTimeout(400);
  const selected = await readPopovers(page);
  console.log("[player-theme popovers selected]", JSON.stringify(selected));
  expect(sameColor(selected.playlistSelectedBg, selected.tokens.sunken)).toBe(
    true,
  );

  // 右键被 #1862 的播放/暂停模型接管，不弹菜单，只能读常驻节点底色。
  const art = selected;
  const overlays = [
    ["art-info", art.artInfoBg],
    ["art-selector-list", art.artSelectorBg],
    ["art-contextmenus", art.artContextmenuBg],
    ["art-settings", art.artSettingsBg],
    ["art-progress-tip", art.artProgressTipBg],
    ["art-control-thumbnails", art.artThumbnailsBg],
    ["art-volume-inner", art.artVolumeInnerBg],
    ["art-notice-inner", art.artNoticeInnerBg],
  ] as const;
  let checked = 0;
  for (const [name, bg] of overlays) {
    if (bg === null) continue;
    checked += 1;
    expect(isBlack(bg), `${name} 底色不应为纯黑`).toBe(false);
    expect(
      sameColor(bg, art.tokens.surface),
      `${name} 底色应 = --app-surface`,
    ).toBe(true);
  }
  expect(checked).toBeGreaterThanOrEqual(5);
  expect(sameColor(art.artContextmenuColor, art.tokens.text)).toBe(true);
  expect(sameColor(art.artSettingsColor, art.tokens.text)).toBe(true);
  expect(sameColor(art.artInfoColor, art.tokens.text)).toBe(true);
});

test("暗色主题：浮层随 .dark 变深且文字随暗色 token", async ({ page }) => {
  await openPlayer(page, { mediaTheme: "follow" });
  await page.locator(".art-control[data-name='rate']").click();
  await expect(page.locator(".rate-menu")).toBeVisible();
  const light = await readPopovers(page);
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.waitForTimeout(200);
  const darkRate = await readPopovers(page);
  console.log("[player-theme popovers dark rate]", JSON.stringify(darkRate));

  expect(isBlack(darkRate.rateMenuBg)).toBe(false);
  expect(sameColor(darkRate.rateMenuBg, darkRate.tokens.surface)).toBe(true);
  expect(sameColor(darkRate.rateMenuColor, darkRate.tokens.text)).toBe(true);
  expect(sameColor(darkRate.rateActiveBg, darkRate.tokens.accentSoft)).toBe(
    true,
  );
  // 暗色浮层底明显暗于浅色
  expect(luminance(darkRate.rateMenuBg!)).toBeLessThan(
    luminance(light.rateMenuBg!) - 40,
  );

  await page.locator(".art-control[data-name='playlist']").click();
  await expect(page.getByTestId("playlist-panel")).toBeVisible();
  const darkPlaylist = await readPopovers(page);
  console.log(
    "[player-theme popovers dark playlist]",
    JSON.stringify(darkPlaylist),
  );
  expect(sameColor(darkPlaylist.playlistBg, darkPlaylist.tokens.surface)).toBe(
    true,
  );
  expect(sameColor(darkPlaylist.playlistColor, darkPlaylist.tokens.text)).toBe(
    true,
  );
  expect(
    sameColor(darkPlaylist.playlistCurrentBg, darkPlaylist.tokens.accentSoft),
  ).toBe(true);

  await page.locator(".art-control[data-name='hints']").click();
  await expect(page.getByTestId("hints-panel")).toBeVisible();
  const darkHints = await readPopovers(page);
  expect(sameColor(darkHints.hintsBg, darkHints.tokens.surface)).toBe(true);
  expect(sameColor(darkHints.hintsColor, darkHints.tokens.text)).toBe(true);

  expect(sameColor(darkHints.artInfoBg, darkHints.tokens.surface)).toBe(true);
  expect(sameColor(darkHints.artSettingsBg, darkHints.tokens.surface)).toBe(
    true,
  );
  expect(sameColor(darkHints.artContextmenuBg, darkHints.tokens.surface)).toBe(
    true,
  );
});

test("浅色主题：按钮悬停提示（hint 伪元素）非黑，随 app-surface/app-text（#1957）", async ({
  page,
}) => {
  await openPlayer(page, { mediaTheme: "follow" });
  const r = await page.evaluate(() => {
    const root = getComputedStyle(document.documentElement);
    const token = (k: string) => root.getPropertyValue(k).trim();
    const p = document.querySelector(".art-video-player") as HTMLElement | null;
    if (!p) return { found: false as const };
    const all = Array.from(p.querySelectorAll<HTMLElement>("*"));
    const ctrl = all.find(
      (el) =>
        /hint--/.test(String(el.className)) &&
        (el.getAttribute("aria-label") || el.getAttribute("data-hint")),
    );
    if (!ctrl) return { found: false as const };
    const after = getComputedStyle(ctrl, "::after");
    const before = getComputedStyle(ctrl, "::before");
    return {
      found: true as const,
      cls: String(ctrl.className).slice(0, 60),
      bg: after.backgroundColor,
      color: after.color,
      surface: token("--app-surface"),
      text: token("--app-text"),
      arrowTop: before.borderTopColor,
      arrowLeft: before.borderLeftColor,
    };
  });
  console.log("[hint-tooltip light]", JSON.stringify(r));
  expect(r.found).toBe(true);
  if (!r.found) return;
  expect(isBlack(r.bg)).toBe(false);
  expect(sameColor(r.bg, r.surface)).toBe(true);
  expect(sameColor(r.color, r.text)).toBe(true);
  // 箭头只染朝向侧（top），侧边保持透明——四边同色会退化成实心矩形条（#1957 复测）。
  expect(sameColor(r.arrowTop, r.surface)).toBe(true);
  expect(
    r.arrowLeft === "rgba(0, 0, 0, 0)" || r.arrowLeft === "transparent",
  ).toBe(true);
});

test("全屏：播放器元素移到 body 后仍保持媒体暗色作用域（#1973 回归）", async ({
  page,
}) => {
  await openPlayer(page, {});
  await shot(page, "windowed-default-dark");
  await page.locator(".art-control[data-name='fullscreen']").click();
  await expect(
    page.locator(".art-video-player.art-fullscreen-web"),
  ).toHaveCount(1);
  const r = await page.evaluate(() => {
    const p = document.querySelector(".art-video-player.art-fullscreen-web");
    return {
      bg: p ? getComputedStyle(p).backgroundColor : null,
      parent: p?.parentElement?.tagName ?? null,
      attr: p?.getAttribute("data-media-theme") ?? null,
    };
  });
  console.log("[fullscreen media theme]", JSON.stringify(r));
  expect(r.parent).toBe("BODY");
  expect(r.bg).toBe("rgb(19, 19, 22)");
  await shot(page, "fullscreen-default-dark");
});

test("全屏：跟随档下背景随应用主题（浅色），且不设媒体作用域", async ({
  page,
}) => {
  await openPlayer(page, { mediaTheme: "follow" });
  await shot(page, "windowed-follow-light");
  await page.locator(".art-control[data-name='fullscreen']").click();
  await expect(
    page.locator(".art-video-player.art-fullscreen-web"),
  ).toHaveCount(1);
  const r = await page.evaluate(() => {
    const p = document.querySelector(".art-video-player.art-fullscreen-web");
    return {
      bg: p ? getComputedStyle(p).backgroundColor : null,
      attr: p?.getAttribute("data-media-theme") ?? null,
    };
  });
  expect(r.attr).toBeNull();
  expect(r.bg).toBe("rgb(247, 247, 246)");
  await shot(page, "fullscreen-follow-light");
});
