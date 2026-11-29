// surface-migration-batch2-v1 / 2.3（#1784）媒体热键读面守护。
//
// Artplayer 内置热键已关（hotkey:false），12 条媒体键全部由 `keybindings` 面
// 解析出的 event.code 注册。用例：
// 1. 改面把 media-mute 重映射到 V：V 静音、旧键 M 不静音。
// 2. 默认面：Space 播停、ArrowRight 快进、ArrowUp 音量增。
// 3. 默认面：其余媒体键逐条生效（快退/音量减/静音/循环/字幕位/时间戳/全屏）。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ART = resolve(process.cwd(), ".artifacts/1784");

const TINY_MP4 = readFileSync(
  resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

const DEFAULTS = JSON.parse(
  readFileSync(
    resolve(process.cwd(), "src-tauri/src/resources/keybindings.default.json"),
    "utf8",
  ),
).items as { id: string; keys: { global?: string; local?: string } }[];

interface StateRow {
  state: string;
  screenshot: string;
  assertion: "passed" | "failed" | "untested";
  recorded_at: string;
  runner: string;
}
const states: StateRow[] = [];

function remap(id: string, chord: string): unknown[] {
  return DEFAULTS.map((item) =>
    item.id === id ? { ...item, keys: { global: chord } } : item,
  );
}

async function boot(page: Page, keybindings: unknown[] | null = null) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (keybindings !== null) {
    await page.addInitScript((items) => {
      (window as unknown as Record<string, unknown>).__biaoyue_keybindings__ =
        items;
    }, keybindings);
  }
  // media:// 是 Tauri 自定义协议，mock 浏览器无处理器；换内置 tiny.mp4 让画面真实可播。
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
          typeof value === "string" && value.startsWith("media://")
            ? DATA
            : value;
        desc.set?.call(this, next);
      },
    });
  }, TINY_MP4);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
    };
    w.__biaoyue_openFile__("/tmp/movies/ep1.mp4", "", "ep1.mp4");
  });
  await page.locator(".art-video-player video").first().waitFor({
    timeout: 10000,
  });
  await page.waitForTimeout(200);
}

/** Artplayer 仅在点击命中容器后置 isFocus，快捷键才会响应。 */
async function focusPlayer(page: Page) {
  await page.locator(".art-video-player").first().click();
}

async function mutePressed(page: Page): Promise<string> {
  return (
    (await page
      .locator('[data-testid^="tab-mute-"]')
      .first()
      .getAttribute("aria-pressed")) ?? ""
  );
}

function videoState(page: Page) {
  return page.evaluate(() => {
    const video = document.querySelector(
      ".art-video-player video",
    ) as HTMLVideoElement;
    return {
      paused: video.paused,
      muted: video.muted,
      currentTime: video.currentTime,
      volume: video.volume,
      duration: video.duration,
    };
  });
}

async function shot(page: Page, state: string) {
  mkdirSync(ART, { recursive: true });
  const file = join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  states.push({
    state,
    screenshot: file,
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
}

test.afterAll(() => {
  const byState = new Map<string, StateRow>();
  for (const row of states) byState.set(row.state, row);
  writeFileSync(
    join(ART, "state-coverage.json"),
    `${JSON.stringify({ task: "1784-media-keys-surface", states: [...byState.values()] }, null, 2)}\n`,
    "utf8",
  );
});

test("改面 media-mute → V：新键静音、旧键 M 不静音", async ({ page }) => {
  await boot(page, remap("media-mute", "V"));
  await focusPlayer(page);

  expect(await mutePressed(page)).toBe("false");

  await page.keyboard.press("v");
  await expect.poll(() => mutePressed(page)).toBe("true");
  await expect.poll(() => videoState(page).then((s) => s.muted)).toBe(true);
  await shot(page, "01-remap-mute-v");

  // 旧键 M 不再触发静音切换（保持 true，不回落）。
  await page.keyboard.press("m");
  await page.waitForTimeout(150);
  expect(await mutePressed(page)).toBe("true");
  expect((await videoState(page)).muted).toBe(true);
  await shot(page, "02-remap-old-m-inert");
});

test("默认面：Space 播停、ArrowRight 快进、ArrowUp 音量增", async ({
  page,
}) => {
  await boot(page);
  await focusPlayer(page);

  // 点击置 isFocus 会顺带 toggle 播放；先归一到已知暂停态。
  if (!(await videoState(page)).paused) {
    await page.keyboard.press(" ");
    await expect.poll(() => videoState(page).then((s) => s.paused)).toBe(true);
  }

  await page.keyboard.press(" ");
  await expect.poll(() => videoState(page).then((s) => s.paused)).toBe(false);
  await page.keyboard.press(" ");
  await expect.poll(() => videoState(page).then((s) => s.paused)).toBe(true);

  const t0 = (await videoState(page)).currentTime;
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => videoState(page).then((s) => s.currentTime))
    .toBeGreaterThan(t0);

  const v0 = (await videoState(page)).volume;
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(() => videoState(page).then((s) => s.volume))
    .toBeGreaterThan(v0);

  await shot(page, "03-default-keys");
});

test("默认面：其余媒体键逐条生效（快退/音量减/静音/循环/字幕位/时间戳/全屏）", async ({
  page,
}) => {
  await boot(page);
  await focusPlayer(page);
  if (!(await videoState(page)).paused) {
    await page.keyboard.press(" ");
    await expect.poll(() => videoState(page).then((s) => s.paused)).toBe(true);
  }

  // 快退：先快进再快退，时间应回落。
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => videoState(page).then((s) => s.currentTime))
    .toBeGreaterThan(0);
  const t1 = (await videoState(page)).currentTime;
  await page.keyboard.press("ArrowLeft");
  await expect
    .poll(() => videoState(page).then((s) => s.currentTime))
    .toBeLessThan(t1);

  // 音量减。
  const v1 = (await videoState(page)).volume;
  await page.keyboard.press("ArrowDown");
  await expect
    .poll(() => videoState(page).then((s) => s.volume))
    .toBeLessThan(v1);

  // 静音切换（默认 M）。
  await page.keyboard.press("m");
  await expect.poll(() => videoState(page).then((s) => s.muted)).toBe(true);
  await page.keyboard.press("m");
  await expect.poll(() => videoState(page).then((s) => s.muted)).toBe(false);

  // 循环模式：按钮图标随模式切换（none → single）。
  const loopIcon = page.locator(".art-control[data-name='loop'] svg");
  await expect(loopIcon).toHaveAttribute("data-icon", "loopNone");
  await page.keyboard.press("l");
  await expect(loopIcon).toHaveAttribute("data-icon", "loopSingle");

  // 字幕上下位置：切换后字幕容器 bottom 变化。
  const subBottom = () =>
    page.evaluate(() => {
      const el = document.querySelector(".art-video-player .art-subtitle");
      return el ? getComputedStyle(el).bottom : "";
    });
  const bottom0 = await subBottom();
  await page.keyboard.press("x");
  await expect.poll(subBottom).not.toBe(bottom0);

  // 时间戳笔记：打开笔记窗（autoFocus 到 textarea，Esc 由其 onKeyDown 关闭）。
  await page.keyboard.press("t");
  await expect(page.locator('[data-testid="timestamp-note"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="timestamp-note"]')).toHaveCount(0);

  // 全屏：F 进出网页全屏。
  const player = page.locator(".art-video-player").first();
  await page.keyboard.press("f");
  await expect(player).toHaveClass(/art-fullscreen-web/);
  await page.keyboard.press("f");
  await expect(player).not.toHaveClass(/art-fullscreen-web/);

  await shot(page, "04-remaining-keys");
});
