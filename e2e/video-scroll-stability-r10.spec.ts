import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * round-10 真机反馈回归：「编辑态滚动视频块颤抖再现」的无头代理守卫。
 *
 * 注意：WKWebView 特有的滚动锚定 / 时序在 headless 完全不复现，本测试是
 * 机制级回归守卫（覆盖层与占位 |Δ|≤1px、回收帧不得被写成屏外再拉回），
 * 真机结论需另行确认。
 *
 * 输出截图到 `.artifacts/r10-video-scroll/`。
 */

const OUT = ".artifacts/r10-video-scroll";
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

async function openDoc(
  page: Page,
  content: string,
  mode: "edit" | "preview",
  name: string,
): Promise<void> {
  await page.evaluate(
    ({ content, mode, name }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(`/tmp/r10scroll/${name}.md`, content, `${name}.md`);
      w.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { content, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
  // 长文档里视频块可能在视口外（CM6 虚拟化 → 覆盖层屏外是正确行为），
  // 只等挂载不要求可见。
  await page
    .locator("[data-media-pane] .art-video-player")
    .first()
    .waitFor({ timeout: 10000, state: "attached" });
}

/** 点击占位非中心位置：命中画面但不落进中心 80×80 的 .art-state（否则会播放）。 */
async function clickWidgetToSelect(
  page: Page,
  widget: ReturnType<Page["locator"]>,
): Promise<void> {
  const box = (await widget.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2);
}

interface Sample {
  d: number;
  off: boolean;
  slotW: number;
  seen: boolean;
}

/** 安装每帧采样器（复刻 round7 的 __r7 逻辑，改名 __r10）。 */
async function installSampler(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__r10 = [] as Sample[];
    let seen = false;
    const tick = () => {
      const host = document.querySelector<HTMLElement>("[data-media-pane]");
      const slot = document.querySelector<HTMLElement>(
        '.cm-media-widget[data-media-kind="video"]',
      );
      if (slot) seen = true;
      if (host) {
        const h = host.getBoundingClientRect();
        const s = slot?.getBoundingClientRect();
        w.__r10.push({
          d: s
            ? Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top))
            : 0,
          off: host.style.left === "-99999px",
          slotW: s?.width ?? 0,
          seen,
        });
      }
      w.__r10Raf = requestAnimationFrame(tick);
    };
    w.__r10Raf = requestAnimationFrame(tick);
  });
}

/** 预热滚动（40 帧往返 + 停中段），复刻 round7。 */
async function warmupScroll(page: Page): Promise<void> {
  const scroller = page.locator(".cm-scroller");
  const max = await scroller.evaluate(
    (el) => el.scrollHeight - el.clientHeight,
  );
  await scroller.evaluate((el, m) => {
    const frames = 40;
    let i = 0;
    const step = () => {
      i += 1;
      const t = i / frames;
      const phase = t < 0.5 ? t * 2 : (1 - t) * 2;
      el.scrollTop = Math.round(phase * m);
      if (i < frames) requestAnimationFrame(step);
      else el.scrollTop = Math.round(m * 0.5);
    };
    requestAnimationFrame(step);
  }, max);
  await page.waitForTimeout(500);
}

/** 鼠标滚轮 14 次 ×160px，复刻 round7。 */
async function wheelScroll(page: Page): Promise<void> {
  const scroller = page.locator(".cm-scroller");
  const box = (await scroller.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 14; i++) {
    await page.mouse.wheel(0, 160);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(400);
}

/** 取出采样并停掉 rAF。 */
async function collectSamples(page: Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    cancelAnimationFrame(w.__r10Raf as number);
    return w.__r10 as Sample[];
  });
}

/** 断言：tracked maxDelta ≤1；回收帧不得屏外。 */
function assertSamples(samples: Sample[]): number {
  const recycled = samples.filter((s) => s.seen && s.slotW === 0);
  const tracked = samples.filter((s) => !s.off && s.slotW > 0);
  const maxDelta = tracked.length
    ? Math.max(...tracked.map((s) => s.d))
    : 0;
  console.log(
    "[r10 scroll]",
    JSON.stringify({
      frames: samples.length,
      tracked: tracked.length,
      recycled: recycled.length,
      recycledOff: recycled.filter((s) => s.off).length,
      maxDelta: Number(maxDelta.toFixed(2)),
    }),
  );
  expect(tracked.length).toBeGreaterThan(10);
  for (const s of tracked) {
    expect(s.d).toBeLessThanOrEqual(1);
  }
  // 回收帧存在（滚动确实让占位进出 DOM）且覆盖层全程未出屏外。
  expect(recycled.length).toBeGreaterThan(0);
  for (const s of recycled) {
    expect(s.off).toBe(false);
  }
  return maxDelta;
}

function buildLongDoc(): string {
  const before = Array.from(
    { length: 40 },
    (_, i) => `前面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 40 },
    (_, i) => `后面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  return `${before}\n\n![clip](<assets/clip.mp4>)\n\n${after}`;
}

test("[r10] 编辑态连续滚动：覆盖层与占位全程 |Δ|≤1px，无屏外抖动", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, buildLongDoc(), "edit", "scrollr10");

  await installSampler(page);
  await warmupScroll(page);
  await wheelScroll(page);

  const samples = await collectSamples(page);
  assertSamples(samples);
  await page.screenshot({ path: path.join(OUT, "scroll-end.png") });
});

test("[r10] 切模式×2 后再滚动：burst 窗口与滚动叠加不抖", async ({ page }) => {
  await boot(page);
  await openDoc(page, buildLongDoc(), "edit", "scrollr10-switch");

  // 先 edit→preview→edit 各一次（等各自 DOM），随后采样。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  await installSampler(page);
  await warmupScroll(page);
  await wheelScroll(page);

  const samples = await collectSamples(page);
  assertSamples(samples);
  await page.screenshot({ path: path.join(OUT, "scroll-after-mode-switch.png") });
});

test("[r10] 选中态滚动：把手层激活下的滚动稳定性", async ({ page }) => {
  await boot(page);
  await openDoc(page, buildLongDoc(), "edit", "scrollr10-sel");

  // 先滚到中段让占位进 DOM，再点击选中挂载 8 向把手层。
  await warmupScroll(page);
  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await widget.waitFor({ timeout: 10000 });
  await clickWidgetToSelect(page, widget);
  await expect(page.locator(".cm-media-resize-layer")).toHaveCount(1);
  await expect(
    page.locator(".cm-media-resize-layer .cm-image-handle"),
  ).toHaveCount(8);

  await installSampler(page);
  await warmupScroll(page);
  await wheelScroll(page);

  const samples = await collectSamples(page);
  assertSamples(samples);

  // 选中态专属：滚动全程把手层不得卸载（rAF 循环全程在跑）。
  const layerCount = await page.locator(".cm-media-resize-layer").count();
  if (layerCount !== 1) {
    console.log(
      "[r10 scroll-selected] 把手层在滚动中卸载，layerCount=" + layerCount,
    );
  }
  expect(layerCount).toBe(1);

  await page.screenshot({ path: path.join(OUT, "scroll-selected.png") });
});

/**
 * Test S4：主线程压力注入变体。
 *
 * 复现率提升探针：用 busy-wait rAF 循环（~30ms/帧）模拟真机 WKWebView 视频
 * 解码/合成对主线程的占用，把 rAF 后半段工作挤进下一帧，制造滚动帧内乱序。
 *
 * 口径放宽说明：压力下若 maxDelta>1 即复现「真机抖动」。本测试是复现探针，
 * 不是门禁守卫——红=复现（有价值信号），绿=压力不足（headless 未复现）。
 */
test("[r10] 压力滚动：主线程争用下覆盖层与占位不抖（复现探针）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, buildLongDoc(), "edit", "scrollr10-stall");

  // 安装 busy-wait 压力循环（固定 30ms，保持确定性）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__r10Stall = true;
    const stall = () => {
      if (!w.__r10Stall) return;
      // busy-wait ~30ms：把 rAF 后半段的工作挤进下一帧，制造滚动帧内乱序
      const start = performance.now();
      while (performance.now() - start < 30) {
        /* spin */
      }
      requestAnimationFrame(stall);
    };
    requestAnimationFrame(stall);
  });

  await installSampler(page);
  await warmupScroll(page);
  await wheelScroll(page);

  // 停压力循环后再收集，避免采样帧本身被 stall 拖慢。
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__r10Stall = false;
  });
  const samples = await collectSamples(page);
  assertSamples(samples);
  await page.screenshot({ path: path.join(OUT, "scroll-stalled.png") });
});
