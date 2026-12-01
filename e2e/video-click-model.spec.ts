import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * #1862 点击模型：单击画面切控制条显隐（不切播放/暂停）、右键切播放/暂停、
 * 双击进网页全屏（不暂停）、右键不弹菜单。独立页签与 MD 内嵌同一模型。
 *
 * 媒体桩：mock 桥的 media:// 文件不存在，把 HTMLMediaElement 的 play/pause/paused
 * 建成浏览器契约（与 video-core.spec.ts 的 installMediaStub 同建模），断言应用调用点。
 */

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

const EVIDENCE_DIR = process.env.EVIDENCE_DIR;
async function shot(page: Page, name: string): Promise<void> {
  if (!EVIDENCE_DIR) return;
  await page.screenshot({ path: path.join(EVIDENCE_DIR, `${name}.png`) });
}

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

/** media:// 在 mock 浏览器无处理器，重写为内置 tiny.mp4 的 data URL（内嵌用例真播放）。 */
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
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openStandalone(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__biaoyue_openFile__("/tmp/movies/ep1.mp4", "", "ep1.mp4");
  });
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });
}

function paused(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const v = document.querySelector(
      ".art-video-player video",
    ) as HTMLVideoElement | null;
    return v ? v.paused : true;
  });
}

function bottomOpacity(page: Page): Promise<number> {
  return page.evaluate(() => {
    const el = document.querySelector(
      ".art-video-player .art-bottom",
    ) as HTMLElement | null;
    return el ? Number(getComputedStyle(el).opacity) : -1;
  });
}

function contextMenuCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const el = document.querySelector(
      ".art-video-player .art-contextmenus",
    ) as HTMLElement | null;
    if (!el) return 0;
    const visible = getComputedStyle(el).display !== "none";
    return visible ? el.querySelectorAll(".art-contextmenu").length : 0;
  });
}

test("[#1862] 单击画面切控制条显隐，不切播放/暂停", async ({ page }) => {
  await installMediaStub(page);
  await boot(page);
  await openStandalone(page);

  const player = page.locator(".art-video-player").first();
  const box = (await player.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  // 起播态 C-6：暂停
  expect(await paused(page)).toBe(true);

  // 控制条初始显示（ArtPlayer 初始 art-control-show）
  expect(await bottomOpacity(page)).toBeGreaterThan(0);
  await shot(page, "01-controls-visible");

  // 单击 → 隐藏控制条，paused 不变（250ms 定时器 + 200ms 过渡）
  await page.mouse.click(cx, cy);
  await expect.poll(() => bottomOpacity(page), { timeout: 3000 }).toBe(0);
  await shot(page, "02-controls-hidden");
  expect(await paused(page)).toBe(true);

  // 再单击 → 恢复显示，paused 仍不变
  await page.mouse.click(cx, cy);
  await expect
    .poll(() => bottomOpacity(page), { timeout: 3000 })
    .toBeGreaterThan(0);
  expect(await paused(page)).toBe(true);
});

test("[#1862] 右键画面切播放/暂停且不弹菜单", async ({ page }) => {
  await installMediaStub(page);
  await boot(page);
  await openStandalone(page);

  const player = page.locator(".art-video-player").first();
  const box = (await player.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  expect(await paused(page)).toBe(true);

  // 右键 → 播放
  await page.mouse.click(cx, cy, { button: "right" });
  expect(await paused(page)).toBe(false);
  expect(await contextMenuCount(page)).toBe(0);
  await shot(page, "03-rightclick-playing");

  // 再右键 → 暂停
  await page.mouse.click(cx, cy, { button: "right" });
  expect(await paused(page)).toBe(true);
  expect(await contextMenuCount(page)).toBe(0);
});

test("[#1862] 双击画面进网页全屏且不暂停", async ({ page }) => {
  await installMediaStub(page);
  await boot(page);
  await openStandalone(page);

  const player = page.locator(".art-video-player").first();
  const box = (await player.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  expect(await paused(page)).toBe(true);

  await page.mouse.dblclick(cx, cy);
  await expect(player).toHaveClass(/art-fullscreen-web/);
  expect(await paused(page)).toBe(true);
  await shot(page, "04-dblclick-fullscreen");

  // 双击退出
  await page.mouse.dblclick(cx, cy);
  await expect(player).not.toHaveClass(/art-fullscreen-web/);
  expect(await paused(page)).toBe(true);
});

test("[#1862] 内嵌画面右键切播放/暂停且不弹菜单", async ({ page }) => {
  await installRealVideo(page);
  await boot(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/emb/doc.md",
      "![clip](assets/clip.mp4)\n",
      "doc.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });

  const box = (await player.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;

  const embeddedPaused = () =>
    page.evaluate(() => {
      const v = document.querySelector(
        "[data-media-pane] .art-video-player video",
      ) as HTMLVideoElement | null;
      return v ? v.paused : true;
    });
  const embeddedMenuCount = () =>
    page.evaluate(() => {
      const el = document.querySelector(
        "[data-media-pane] .art-video-player .art-contextmenus",
      ) as HTMLElement | null;
      if (!el) return 0;
      return getComputedStyle(el).display !== "none"
        ? el.querySelectorAll(".art-contextmenu").length
        : 0;
    });

  expect(await embeddedPaused()).toBe(true);

  await page.mouse.click(cx, cy, { button: "right" });
  await expect.poll(embeddedPaused, { timeout: 5000 }).toBe(false);
  expect(await embeddedMenuCount()).toBe(0);
  await shot(page, "05-embedded-rightclick");

  await page.mouse.click(cx, cy, { button: "right" });
  await expect.poll(embeddedPaused, { timeout: 5000 }).toBe(true);
  expect(await embeddedMenuCount()).toBe(0);
});
