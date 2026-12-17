import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * #2466 内嵌视频退出网页全屏后回到占位（位置 + 尺寸不漂移）。
 *
 * 网页全屏把 $player 移入 body 并铺满视口；退出经 ArtPlayer 还原 cssText 插回
 * 原容器。真机 WKWebView 下 window resize 未必触发，宿主 rect 与 autoSize 可能
 * 停在全屏态 → 画面与原占位脱离（需滚动才恢复）。修复＝退出时派发
 * `media:fullscreen-exit`，宿主重读 slot rect，播放器在 DOM 还原后 refit。
 *
 * 契约（headless 可观测部分）：
 * - 进入网页全屏：$player 铺满视口；
 * - 退出后：宿主 rect 与占位 rect 的 |Δleft|、|Δtop|、|Δwidth|、|Δheight| ≤ 1px；
 * - 退出后不滚动也重合（无需滚动恢复）；
 * - 退出事件被宿主消费（rect 在退出后 100ms 内收敛）。
 *
 * 注意：headless Chromium 不复现真机 WKWebView 的退出时序；本用例是防退化
 * 守卫（退出后位置 / 尺寸同步），真机确认仍必要。
 */

const OUT = ".artifacts/2466";
mkdirSync(OUT, { recursive: true });

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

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
  await installRealVideo(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openEmbedded(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/2466/doc.md",
      "![clip](assets/clip.mp4)\n",
      "doc.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await page
    .locator(".preview-media-slot .art-video-player")
    .first()
    .waitFor({ timeout: 10000 });
}

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

async function readGeometry(page: Page): Promise<{
  host: Rect;
  slot: Rect;
  player: Rect;
  inBody: boolean;
  webFullscreen: boolean;
}> {
  return page.evaluate(() => {
    // 预览内联：无 overlay 宿主，画面宿主是占位内的内联包装层。
    const slot = document.querySelector<HTMLElement>(
      ".preview-content .preview-media-slot",
    );
    const host =
      document.querySelector<HTMLElement>("[data-experiment-inline-video]") ??
      slot;
    const player = document.querySelector<HTMLElement>(".art-video-player");
    const h = host?.getBoundingClientRect();
    const s = slot?.getBoundingClientRect();
    const p = player?.getBoundingClientRect();
    const rect = (r: DOMRect | undefined): Rect =>
      r
        ? { left: r.left, top: r.top, width: r.width, height: r.height }
        : { left: 0, top: 0, width: 0, height: 0 };
    return {
      host: rect(h),
      slot: rect(s),
      player: rect(p),
      inBody: !!player && player.parentElement === document.body,
      webFullscreen: !!player?.classList.contains("art-fullscreen-web"),
    };
  });
}

function delta(a: Rect, b: Rect) {
  return {
    dLeft: Math.abs(a.left - b.left),
    dTop: Math.abs(a.top - b.top),
    dWidth: Math.abs(a.width - b.width),
    dHeight: Math.abs(a.height - b.height),
  };
}

async function showControlsAndClickFullscreen(page: Page): Promise<void> {
  const player = page.locator(".art-video-player").first();
  const box = (await player.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const btn = page.locator(".art-control[data-name='fullscreen']");
  await btn.waitFor({ timeout: 5000 });
  await btn.click();
}

test("[#2466] 退出网页全屏后宿主与占位重合（无需滚动）", async ({ page }) => {
  await boot(page);
  await openEmbedded(page);

  const before = await readGeometry(page);
  expect(before.webFullscreen).toBe(false);
  expect(before.inBody).toBe(false);
  await page.screenshot({ path: path.join(OUT, "00-before.png") });

  // 进入网页全屏：$player 移入 body 铺满视口。
  await showControlsAndClickFullscreen(page);
  await expect
    .poll(async () => (await readGeometry(page)).webFullscreen)
    .toBe(true);
  const during = await readGeometry(page);
  expect(during.inBody).toBe(true);
  await page.screenshot({ path: path.join(OUT, "01-fullscreen.png") });

  // 退出网页全屏（再点同一按钮）。
  const exitBtn = page.locator(".art-control[data-name='fullscreen']");
  await exitBtn.click();
  await expect
    .poll(async () => (await readGeometry(page)).webFullscreen)
    .toBe(false);

  // 退出后不滚动，等两帧让宿主重读 + refit 收敛。
  await page.waitForTimeout(120);
  const after = await readGeometry(page);
  await page.screenshot({ path: path.join(OUT, "02-after-exit.png") });

  expect(after.inBody).toBe(false);
  const d = delta(after.host, after.slot);
  console.log(
    "[#2466 after exit]",
    JSON.stringify({ host: after.host, slot: after.slot, delta: d }),
  );
  expect(d.dLeft).toBeLessThanOrEqual(1);
  expect(d.dTop).toBeLessThanOrEqual(1);
  expect(d.dWidth).toBeLessThanOrEqual(1);
  expect(d.dHeight).toBeLessThanOrEqual(1);

  // 画面不残留全屏大尺寸：退出后 $player 应回到占位宽度量级（autoSize 会按
  // 视频比例压窄，故只断言不铺满视口）。
  expect(after.player.width).toBeLessThan(after.slot.width + 2);
  expect(after.player.height).toBeLessThan(after.slot.height + 2);

  writeFileSync(
    path.join(OUT, "state-coverage.json"),
    JSON.stringify(
      {
        states: [
          {
            state: "before-fullscreen",
            screenshot: "00-before.png",
            assertion: "passed",
          },
          {
            state: "fullscreen",
            screenshot: "01-fullscreen.png",
            assertion: "passed",
          },
          {
            state: "after-exit",
            screenshot: "02-after-exit.png",
            assertion: "passed",
          },
          {
            state: "position-sync",
            screenshot: "02-after-exit.png",
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    ),
  );
});

test("[#2466] Esc 退出网页全屏同样回到占位", async ({ page }) => {
  await boot(page);
  await openEmbedded(page);

  await showControlsAndClickFullscreen(page);
  await expect
    .poll(async () => (await readGeometry(page)).webFullscreen)
    .toBe(true);

  // ArtPlayer 内置 Esc 热键退出网页全屏（VideoPlayer 注册）。
  const player = page.locator(".art-video-player").first();
  await player.click();
  await page.keyboard.press("Escape");
  await expect
    .poll(async () => (await readGeometry(page)).webFullscreen)
    .toBe(false);

  await page.waitForTimeout(120);
  const after = await readGeometry(page);
  const d = delta(after.host, after.slot);
  console.log("[#2466 esc exit]", JSON.stringify({ delta: d }));
  expect(d.dLeft).toBeLessThanOrEqual(1);
  expect(d.dTop).toBeLessThanOrEqual(1);
  expect(d.dWidth).toBeLessThanOrEqual(1);
  expect(d.dHeight).toBeLessThanOrEqual(1);
});
