import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mkdirSync } from "node:fs";

/**
 * #2282 图片语法引用的视频（`![…mp4](<assets/…mp4>){width=863}`）在预览态
 * 与编辑态都走 ArtPlayer，且 {width} 属性语义与图片一致。
 *
 * 用户复现文档：中汽系统搭建情况对称1110.md:55（图片语法 + mp4 + {width}）。
 * 修复前预览态 image() 的 video 分支丢弃属性块，槽宽恒为 2/3，编辑态却生效
 * ——两模式不一致；预览槽也无 16:9 稳定盒。
 *
 * media:// 在 mock 浏览器无处理器：用 CDP 拦截把 media:// 请求兑现成内置
 * tiny.mp4 字节，才能真播放并断言 currentTime。
 */

const OUT = ".artifacts/2282";
mkdirSync(OUT, { recursive: true });

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
);

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*media://*", requestStage: "Request" }],
  });
  cdp.on("Fetch.requestPaused", async (event) => {
    try {
      await cdp.send("Fetch.fulfillRequest", {
        requestId: event.requestId,
        responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "video/mp4" }],
        body: TINY_MP4.toString("base64"),
      });
    } catch {
      /* 已取消的请求忽略 */
    }
  });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  doc: string,
  mode: "preview" | "edit",
  name = "doc",
): Promise<void> {
  await page.evaluate(
    ({ doc, mode, name }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(`/tmp/2282/${name}.md`, doc, `${name}.md`);
      win.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { doc, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
}

test("[#2282] 预览态图片语法视频可播、{width} 生效、无原生 video", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>){width=863}\n", "preview");

  const slot = page.locator(".preview-content .preview-media-slot");
  await expect(slot).toHaveCount(1);
  await expect(slot).toHaveAttribute("data-media-src", /media:\/\//);
  await expect(slot).toHaveAttribute("width", "863");

  const player = page.locator("[data-media-pane] .art-video-player").first();
  await expect(player).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".preview-content video")).toHaveCount(0);

  const box = await slot.boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(863);

  const btn = page.locator("[data-media-pane] .art-control-playAndPause");
  await btn.waitFor({ timeout: 10000 });
  await btn.click();
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (
              document.querySelector(
                "[data-media-pane] .art-video-player video",
              ) as HTMLVideoElement | null
            )?.currentTime ?? 0,
        ),
      { timeout: 10000 },
    )
    .toBeGreaterThan(0);

  await page.screenshot({ path: `${OUT}/green-preview-image-syntax.png`, fullPage: true });
});

test("[#2282] 预览态无 {width} 时保持默认 2/3 宽占位（不回归）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](assets/clip.mp4)\n", "preview");

  const ratio = await page.evaluate(() => {
    const fig = document.querySelector(".preview-content figure");
    const slot = document.querySelector(
      ".preview-content .preview-media-slot",
    ) as HTMLElement | null;
    if (!fig || !slot) return 0;
    return (
      slot.getBoundingClientRect().width / fig.getBoundingClientRect().width
    );
  });
  expect(Math.abs(ratio - 0.667)).toBeLessThanOrEqual(0.05);
});

test("[#2282] 编辑态图片语法视频挂 ArtPlayer 且 {width} 生效", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>){width=863}\n", "edit");

  const slot = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(slot).toHaveCount(1);
  await expect(slot).toHaveAttribute("data-media-src", /media:\/\//);
  const box = await slot.boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(863);

  const player = page.locator("[data-media-pane] .art-video-player").first();
  await expect(player).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".cm-content video")).toHaveCount(0);

  await page.screenshot({ path: `${OUT}/green-edit-image-syntax.png`, fullPage: true });
});

test("[#2282] 普通图片语法（jpg）不受影响", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![pic](assets/pic.png){width=719}\n", "preview");

  const img = page.locator(".preview-content img").first();
  await expect(img).toHaveCount(1);
  await expect(img).toHaveAttribute("width", "719");
  await expect(page.locator(".preview-content .preview-media-slot")).toHaveCount(
    0,
  );
});

test("[#2282] 链接式视频嵌入（无属性块）行为不变", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](assets/clip.mp4)\n", "preview");
  await expect(
    page.locator(".preview-content .preview-media-slot"),
  ).toHaveCount(1);
  await expect(
    page.locator("[data-media-pane] .art-video-player"),
  ).toBeVisible({ timeout: 10000 });
});
