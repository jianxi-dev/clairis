import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openEmbeddedVideo(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (path: string, content: string, title: string) => void;
      }
    ).__biaoyue_openFile__?.(
      "/tmp/emb/doc.md",
      "![clip](assets/clip.mp4)\n",
      "doc.md",
    );
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  const art = page.locator("[data-media-pane] .art-video-player").first();
  await art.waitFor({ timeout: 5000 });
  await art.locator(".art-control-hints").hover();
  await expect(page.locator('[data-testid="hints-panel"]')).toBeVisible();
}

test("[#2377] MD 内嵌视频 hints 浮层不越出播放器容器（底缘 + 右缘）", async ({
  page,
}) => {
  await boot(page);
  await openEmbeddedVideo(page);

  const box = await page.locator('[data-testid="hints-panel"]').boundingBox();
  const art = await page.locator("[data-media-pane] .art-video-player").first().boundingBox();
  expect(box).not.toBeNull();
  expect(art).not.toBeNull();

  const containerRight = art!.x + art!.width;
  const containerBottom = art!.y + art!.height;
  expect(box!.x + box!.width).toBeLessThanOrEqual(containerRight + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(containerBottom + 1);
});
