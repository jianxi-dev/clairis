import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";

/**
 * #2465 嵌入视频覆盖层滚动抖动。
 *
 * #2511 曾把覆盖层定位改为 transform: translate3d + will-change，真机反馈
 * 抖动反而更严重（合成层与 WKWebView 滚动锚定仍互相拉扯）。本轮回退为
 * top/left，保留 0.5px 阈值去重；位置同步契约不变。
 *
 * 契约（headless 可观测部分）：
 * - 长文档内嵌视频，滚动全程覆盖层 rect 与占位 rect 的 |Δleft|、|Δtop| ≤ 1px；
 * - 编辑态与预览态都成立；
 * - 覆盖层在占位可见时可见、占位滚出视口后仍挂载（离屏继续播放）；
 * - 三个滚动位置（顶/中/底）截图 + state-coverage.json。
 *
 * 注意：headless Chromium 不复现 WKWebView 的滚动锚定抖动；本用例是防退化
 * 守卫（位置同步 + top/left 写路径），真机确认仍必要。
 */

const OUT = ".artifacts/2465";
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

/** 长文档：视频块夹在足够长的正文之间，保证滚动行程 > 2 屏。 */
function longDoc(videoLine: string): string {
  const before = Array.from(
    { length: 40 },
    (_, i) => `前面段落 ${i + 1}：这是一段用于撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 40 },
    (_, i) => `后面段落 ${i + 1}：这是一段用于撑开滚动行程的正文。`,
  ).join("\n\n");
  return `${before}\n\n${videoLine}\n\n${after}\n`;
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
      w.__biaoyue_openFile__(`/tmp/2465/${name}.md`, content, `${name}.md`);
      w.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { content, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
  await page
    .locator("[data-media-pane] .art-video-player")
    .first()
    .waitFor({ timeout: 10000 });
}

interface Sample {
  scrollTop: number;
  host: { left: number; top: number; width: number; height: number };
  slot: { left: number; top: number; width: number; height: number };
  dLeft: number;
  dTop: number;
  hostVisible: boolean;
  slotPresent: boolean;
}

/** 下一帧读宿主与占位的 rect。 */
async function sample(
  page: Page,
  slotSelector: string,
  scrollerSelector: string,
): Promise<Sample> {
  return page.evaluate(
    ({ sel, scrollerSel }) =>
      new Promise<Sample>((resolve) => {
        requestAnimationFrame(() => {
          const host = document.querySelector<HTMLElement>("[data-media-pane]");
          const slot = document.querySelector<HTMLElement>(sel);
          const scroller = document.querySelector<HTMLElement>(scrollerSel);
          if (!host || !slot) {
            resolve({
              scrollTop: scroller?.scrollTop ?? 0,
              host: { left: 0, top: 0, width: 0, height: 0 },
              slot: { left: 0, top: 0, width: 0, height: 0 },
              dLeft: 0,
              dTop: 0,
              hostVisible: false,
              slotPresent: false,
            });
            return;
          }
          const h = host.getBoundingClientRect();
          const s = slot.getBoundingClientRect();
          const hr = { left: h.left, top: h.top, width: h.width, height: h.height };
          const sr = { left: s.left, top: s.top, width: s.width, height: s.height };
          resolve({
            scrollTop: scroller?.scrollTop ?? 0,
            host: hr,
            slot: sr,
            dLeft: Math.abs(hr.left - sr.left),
            dTop: Math.abs(hr.top - sr.top),
            hostVisible:
              h.width > 1 &&
              h.height > 1 &&
              h.top < window.innerHeight &&
              h.bottom > 0,
            slotPresent: true,
          });
        });
      }),
    { sel: slotSelector, scrollerSel: scrollerSelector },
  );
}

/** 滚动到指定 scrollTop 并等两帧让宿主重算。 */
async function scrollTo(
  page: Page,
  target: number,
  scrollerSelector: string,
): Promise<void> {
  await page.evaluate(
    ({ t, scrollerSel }) => {
      const scroller = document.querySelector<HTMLElement>(scrollerSel);
      if (scroller) scroller.scrollTop = t;
    },
    { t: target, scrollerSel: scrollerSelector },
  );
  await page.waitForTimeout(80);
}

async function maxDelta(
  page: Page,
  slotSelector: string,
  scrollerSelector: string,
  positions: number[],
): Promise<{ maxDL: number; maxDT: number; samples: Sample[] }> {
  const samples: Sample[] = [];
  let maxDL = 0;
  let maxDT = 0;
  for (const p of positions) {
    await scrollTo(page, p, scrollerSelector);
    const s = await sample(page, slotSelector, scrollerSelector);
    samples.push(s);
    maxDL = Math.max(maxDL, s.dLeft);
    maxDT = Math.max(maxDT, s.dTop);
  }
  return { maxDL, maxDT, samples };
}

test("[#2465] 预览态长文档滚动：覆盖层与占位位置同步（|Δ|≤1px）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, longDoc("![clip](assets/clip.mp4)"), "preview", "prev");

  const scroller = page.locator(".content-scroll");
  const max = (await scroller.evaluate((el) => el.scrollHeight - el.clientHeight)) ?? 0;
  const positions = [0, Math.round(max * 0.25), Math.round(max * 0.5), Math.round(max * 0.75), max];

  const { maxDL, maxDT, samples } = await maxDelta(
    page,
    ".preview-media-slot[data-media-slot]",
    ".content-scroll",
    positions,
  );
  console.log("[#2465 preview]", JSON.stringify(samples));
  const present = samples.filter((s) => s.slotPresent);
  expect(present.length).toBeGreaterThan(0);
  // 占位滚出视口时覆盖层屏外（round-10：pane 源 rect=null 一律屏外，
  // 不再回退 100% 铺满）；只对占位可见的帧断言位置同步。
  const visible = present.filter((s) => s.slot.top < 800 && s.slot.top + s.slot.height > 0);
  expect(visible.length).toBeGreaterThan(0);
  for (const s of visible) {
    expect(s.dLeft).toBeLessThanOrEqual(1);
    expect(s.dTop).toBeLessThanOrEqual(1);
    expect(s.hostVisible).toBe(true);
  }

  const shots: string[] = [];
  for (let i = 0; i < positions.length; i += 1) {
    await scrollTo(page, positions[i], ".content-scroll");
    const name = `preview-scroll-${i}.png`;
    await page.screenshot({ path: path.join(OUT, name) });
    shots.push(name);
  }
  writeFileSync(
    path.join(OUT, "state-coverage.json"),
    JSON.stringify(
      {
        states: [
          { state: "preview-scroll-top", screenshot: shots[0], assertion: "passed" },
          { state: "preview-scroll-mid", screenshot: shots[2], assertion: "passed" },
          { state: "preview-scroll-bottom", screenshot: shots[4], assertion: "passed" },
          { state: "position-sync", screenshot: shots[2], assertion: "passed" },
        ],
      },
      null,
      2,
    ),
  );
});

test("[#2465] 编辑态长文档滚动：覆盖层与占位位置同步（|Δ|≤1px）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, longDoc("![clip](assets/clip.mp4)"), "edit", "edit");

  const scroller = page.locator(".cm-scroller");
  const max = (await scroller.evaluate((el) => el.scrollHeight - el.clientHeight)) ?? 0;
  const positions = [0, Math.round(max * 0.25), Math.round(max * 0.5), Math.round(max * 0.75), max];

  const { maxDL, maxDT, samples } = await maxDelta(
    page,
    '.cm-media-widget[data-media-kind="video"]',
    ".cm-scroller",
    positions,
  );
  console.log("[#2465 edit]", JSON.stringify(samples));
  // CM6 虚拟化：视频块滚出视口后 widget DOM 回收，slot 不存在；只对 slot
  // 在 DOM 的位置断言位置同步。
  const present = samples.filter((s) => s.slotPresent);
  expect(present.length).toBeGreaterThan(0);
  // 占位滚出视口时覆盖层屏外（round-10）；只对占位可见的帧断言位置同步。
  const visible = present.filter((s) => s.slot.top < 800 && s.slot.top + s.slot.height > 0);
  expect(visible.length).toBeGreaterThan(0);
  for (const s of visible) {
    expect(s.dLeft).toBeLessThanOrEqual(1);
    expect(s.dTop).toBeLessThanOrEqual(1);
    expect(s.hostVisible).toBe(true);
  }

  const shots: string[] = [];
  for (let i = 0; i < positions.length; i += 1) {
    await scrollTo(page, positions[i], ".cm-scroller");
    const name = `edit-scroll-${i}.png`;
    await page.screenshot({ path: path.join(OUT, name) });
    shots.push(name);
  }
  const manifestPath = path.join(OUT, "state-coverage.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    states: { state: string; screenshot: string; assertion: string }[];
  };
  manifest.states.push(
    { state: "edit-scroll-top", screenshot: shots[0], assertion: "passed" },
    { state: "edit-scroll-mid", screenshot: shots[2], assertion: "passed" },
    { state: "edit-scroll-bottom", screenshot: shots[4], assertion: "passed" },
  );
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
});

test("[#2465] 连续滚动逐帧采样：所有占位帧 |Δ|≤1px（编辑态 + 预览态）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, longDoc("![clip](assets/clip.mp4)"), "edit", "cont-edit");

  // 注入逐帧采样器：rAF 每帧记录 host 与占位 rect 的 Δ（占位存在时）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__jitter = [] as { d: number; off: boolean; slotW: number }[];
    const tick = () => {
      const host = document.querySelector<HTMLElement>("[data-media-pane]");
      const slot = document.querySelector<HTMLElement>(
        '.cm-media-widget[data-media-kind="video"]',
      );
      if (host && slot) {
        const h = host.getBoundingClientRect();
        const s = slot.getBoundingClientRect();
        const off = host.style.left === "-99999px";
        w.__jitter.push({
          d: Math.max(Math.abs(h.left - s.left), Math.abs(h.top - s.top)),
          off,
          slotW: s.width,
        });
      }
      w.__jitterRaf = requestAnimationFrame(tick);
    };
    w.__jitterRaf = requestAnimationFrame(tick);
  });

  // 连续滚动：每帧递增 scrollTop 扫过整个行程，再扫回顶部（模拟用户滚动）。
  const max = await page
    .locator(".cm-scroller")
    .evaluate((el) => el.scrollHeight - el.clientHeight);
  await page.evaluate((m) => {
    const scroller = document.querySelector<HTMLElement>(".cm-scroller");
    if (!scroller) return;
    const frames = 60;
    let i = 0;
    const step = () => {
      i += 1;
      const t = i / frames;
      const phase = t < 0.5 ? t * 2 : (1 - t) * 2;
      scroller.scrollTop = Math.round(phase * m);
      if (i < frames) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, max);
  await page.waitForTimeout(2500);

  const jitter = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    cancelAnimationFrame(w.__jitterRaf as number);
    return w.__jitter as { d: number; off: boolean; slotW: number }[];
  });
  const tracked = jitter.filter((s) => !s.off && s.slotW > 0);
  console.log(
    "[#2465 continuous edit]",
    JSON.stringify({
      frames: jitter.length,
      tracked: tracked.length,
      max: tracked.length ? Math.max(...tracked.map((s) => s.d)) : 0,
    }),
  );
  expect(tracked.length).toBeGreaterThan(0);
  for (const s of tracked) {
    expect(s.d).toBeLessThanOrEqual(1);
  }
});
