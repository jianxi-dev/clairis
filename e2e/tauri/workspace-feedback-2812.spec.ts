// #2812 真机复测跟进：编辑态显式宽度/裁剪图拖窄窗格不抖（定宽根 + 单调缩放）、
// 编辑态嵌入视频覆盖层随 .cm-scroller 原生滚动（同帧对齐，不再 JS 追赶漂移）。
import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "../helpers/png";

const IMG = makePngDataUrl(1200, 800, [120, 140, 160]);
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
    if (!desc?.get || !desc?.set) return;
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

async function boot(page: Page, md: string) {
  await installRealVideo(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((src: string) => {
    (
      window as unknown as Record<string, any>
    ).__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/tmp/fb2812/fb2812.md", body, "fb2812.md");
    w.__biaoyue_store__.getState().setEditorMode("edit");
  }, md);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

test("编辑态显式宽度/裁剪图拖窄窗格：定宽根 + 缩放全程单调不回跳", async ({
  page,
}) => {
  const para = Array.from(
    { length: 20 },
    (_, i) => `第${i}段正文内容，复测拖窄分栏图片缩放稳定性。`,
  ).join("\n\n");
  const md = [
    "![crop](assets/crop.png){width=719 height=427 crop=100,50,1000,700}",
    "",
    "![plain](assets/plain.png){width=719 height=427}",
    "",
    para,
    "",
    para,
  ].join("\n");
  await page.setViewportSize({ width: 1200, height: 800 });
  await boot(page, md);
  await page.getByTestId("pane-menu-button").click();
  await page.locator('[data-menu-item="splitRight"]').click();
  await expect.poll(() => page.locator("[data-pane-id]").count()).toBe(2);
  await page.waitForFunction(() => {
    const imgs = Array.from(
      document.querySelectorAll(".cm-image-widget img"),
    ) as HTMLImageElement[];
    return (
      imgs.length >= 2 && imgs.every((i) => i.complete && i.naturalWidth > 0)
    );
  });

  // WebKit 的抖动根因是 inline-block 自动宽 + 容器/子级双百分比 max-width
  // 的循环求解；headless Chromium 不复现循环，这里锁住可观测前置契约：
  // 显式宽度与裁剪 widget 的外盒必须带确定 inline width（max-width:100% 钳制）。
  const roots = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>(".cm-image-widget")).map(
      (el) => ({
        width: el.style.width,
        maxWidth: el.style.maxWidth,
        crop: !!el.querySelector(".image-crop-window"),
      }),
    ),
  );
  expect(roots.filter((r) => r.crop)).toHaveLength(1);
  expect(roots.filter((r) => !r.crop)).toHaveLength(1);
  for (const root of roots) {
    expect(root.width).toMatch(/^\d+px$/);
    expect(root.maxWidth).toBe("100%");
  }

  const divider = page.locator('[data-testid="pane-divider"]').first();
  const box = (await divider.boundingBox())!;
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__samples = [];
    let running = true;
    w.__stop = () => (running = false);
    const tick = () => {
      if (!running) return;
      const panes = Array.from(
        document.querySelectorAll<HTMLElement>("[data-pane-id]"),
      );
      const pane = panes.find((p) => p.querySelector(".cm-image-widget"));
      if (!pane) {
        requestAnimationFrame(tick);
        return;
      }
      const pr = pane.getBoundingClientRect();
      const crop = pane.querySelector<HTMLElement>(".image-crop-window");
      const plain = pane.querySelector<HTMLElement>(
        ".cm-image-widget:not(:has(.image-crop-window)) img",
      );
      const cr = crop?.getBoundingClientRect();
      const pl = plain?.getBoundingClientRect();
      w.__samples.push({
        paneW: pr.width,
        paneRight: pr.right,
        cropW: cr?.width ?? null,
        cropH: cr?.height ?? null,
        cropRight: cr?.right ?? null,
        plainW: pl?.width ?? null,
        plainRight: pl?.right ?? null,
      });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const startX = box.x + box.width / 2;
  for (let i = 1; i <= 36; i++) {
    await page.mouse.move(startX - (i * 220) / 36, box.y + box.height / 2);
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await page.waitForTimeout(150);
  const samples = (
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__stop();
      return w.__samples as Array<{
        paneW: number;
        paneRight: number;
        cropW: number;
        cropH: number;
        cropRight: number;
        plainW: number;
        plainRight: number;
      }>;
    })
  ).filter((s) => s.cropW > 0 && s.plainW > 0);
  expect(samples.length).toBeGreaterThan(10);
  const first = samples[0];
  const last = samples[samples.length - 1];
  expect(last.paneW).toBeLessThan(first.paneW - 150);
  expect(last.cropW).toBeLessThan(first.cropW - 80);
  expect(last.plainW).toBeLessThan(first.plainW - 80);
  // 拖窄方向：图片宽度不得在相邻帧反向变大（无来回抖动），末尾不越格。
  let reversals = 0;
  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    if (cur.paneW < prev.paneW - 1) {
      if (cur.cropW > prev.cropW + 1) reversals += 1;
      if (cur.plainW > prev.plainW + 1) reversals += 1;
    }
  }
  expect(reversals).toBe(0);
  expect(last.cropRight).toBeLessThanOrEqual(last.paneRight + 1);
  expect(last.plainRight).toBeLessThanOrEqual(last.paneRight + 1);
  expect(Math.abs(last.cropH / last.cropW - 427 / 719)).toBeLessThan(0.02);
});

test("编辑态嵌入视频：滚动覆盖层与占位同帧对齐（原生跟随不漂移）", async ({
  page,
}) => {
  const before = Array.from(
    { length: 2 },
    (_, i) => `前面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  const after = Array.from(
    { length: 30 },
    (_, i) => `后面段落 ${i + 1}：撑开滚动行程的正文。`,
  ).join("\n\n");
  await page.setViewportSize({ width: 1200, height: 800 });
  await boot(page, `${before}\n\n![clip](<assets/clip.mp4>)\n\n${after}`);
  await page
    .locator('.cm-media-widget[data-media-kind="video"]')
    .waitFor({ timeout: 10000 });
  await page.locator("[data-media-pane]").waitFor({ timeout: 10000 });

  const result = await page.evaluate(async () => {
    const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
    const slot = document.querySelector<HTMLElement>(
      '.cm-media-widget[data-media-kind="video"]',
    )!;
    const host = document.querySelector<HTMLElement>("[data-media-pane]")!;
    const gap = () => {
      const s = slot.getBoundingClientRect();
      const h = host.getBoundingClientRect();
      return Math.max(Math.abs(s.left - h.left), Math.abs(s.top - h.top));
    };
    const beforeGap = gap();
    // 把视频滚到视口中部并等待稳定。
    const initialTop = slot.getBoundingClientRect().top;
    scroller.scrollTop += initialTop - 260;
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
    const settledGap = gap();
    // 同步滚动后立即读取（不等 scroll 事件 / rAF）：模拟 WKWebView 合成器
    // 已滚动而 JS 尚未被回调的帧，旧覆盖层此时仍停在旧视口坐标 → 漂移。
    const scrollBefore = scroller.scrollTop;
    scroller.scrollTop += 180;
    const immediate = gap();
    const movedBy = scroller.scrollTop - scrollBefore;
    await new Promise((r) =>
      requestAnimationFrame(() => requestAnimationFrame(r)),
    );
    const afterRaf = gap();
    return {
      beforeGap,
      settledGap,
      immediate,
      movedBy,
      afterRaf,
      insideScroller: scroller.contains(host),
      hostParentClass: host.parentElement?.className ?? "",
    };
  });
  expect(result.beforeGap).toBeLessThanOrEqual(1);
  expect(result.settledGap).toBeLessThanOrEqual(1);
  expect(result.movedBy).toBeGreaterThan(100);
  // 核心：同一 JS 任务内（未派发 scroll 回调）也必须已对齐；原生滚动宿主
  // 把覆盖层挂进 .cm-scroller，滚动由浏览器同步带动，JavaScript 无需追赶。
  expect(result.immediate).toBeLessThanOrEqual(1);
  expect(result.afterRaf).toBeLessThanOrEqual(1);
  expect(result.insideScroller).toBe(true);
  expect(result.hostParentClass).toContain("cm-scroller");
});
