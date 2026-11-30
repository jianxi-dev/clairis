import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

async function openPlayer(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/Users/test/clip.mp4", "", "clip.mp4");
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
}

async function openVisual(page: Page): Promise<void> {
  await page.locator(".art-control[data-name='visual']").click();
  await expect(page.getByTestId("visual-panel")).toBeVisible({ timeout: 3000 });
}

async function videoStyle(page: Page) {
  return page.evaluate(() => {
    const v = document.querySelector(".art-video-player video") as HTMLElement;
    const cs = getComputedStyle(v);
    return {
      transform: v.style.transform,
      filter: v.style.filter,
      computed: cs.transform,
    };
  });
}

const EVIDENCE_DIR = process.env.EVIDENCE_DIR;

test("对比度滑块存在且位于亮度下方，默认 100%", async ({ page }) => {
  await openPlayer(page);
  await openVisual(page);

  const contrast = page.getByTestId("visual-contrast");
  await expect(contrast).toBeVisible();
  await expect(contrast).toHaveAttribute("min", "60");
  await expect(contrast).toHaveAttribute("max", "160");
  expect(await contrast.inputValue()).toBe("100");

  const brightnessBox = await page
    .getByTestId("visual-brightness")
    .boundingBox();
  const contrastBox = await contrast.boundingBox();
  expect(contrastBox).not.toBeNull();
  expect(brightnessBox).not.toBeNull();
  expect(contrastBox!.y).toBeGreaterThan(brightnessBox!.y);

  if (EVIDENCE_DIR) {
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "01-contrast-slider.png"),
    });
  }
});

test("拖动对比度滑块改变 filter，亮度+对比度共存，重置回默认", async ({
  page,
}) => {
  await openPlayer(page);
  await openVisual(page);

  const contrast = page.getByTestId("visual-contrast");
  const box = await contrast.boundingBox();
  expect(box).not.toBeNull();
  const { x, y, width, height } = box!;
  const cy = y + height / 2;
  await page.mouse.move(x + width * 0.4, cy);
  await page.mouse.down();
  await page.mouse.move(x + width * 0.7, cy, { steps: 6 });
  await page.mouse.up();

  const value = Number(await contrast.inputValue());
  expect(value).toBeGreaterThan(100);
  const filter = (await videoStyle(page)).filter;
  expect(filter).toContain("brightness(1)");
  expect(filter).toContain(`contrast(${value / 100})`);

  if (EVIDENCE_DIR) {
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "02-contrast-dragged.png"),
    });
  }

  const brightness = page.getByTestId("visual-brightness");
  const bBox = await brightness.boundingBox();
  expect(bBox).not.toBeNull();
  const bCy = bBox!.y + bBox!.height / 2;
  await page.mouse.move(bBox!.x + bBox!.width * 0.4, bCy);
  await page.mouse.down();
  await page.mouse.move(bBox!.x + bBox!.width * 0.7, bCy, { steps: 6 });
  await page.mouse.up();

  const filter2 = (await videoStyle(page)).filter;
  expect(filter2).toContain("brightness(");
  expect(filter2).toContain("contrast(");
  expect(filter2).not.toContain("brightness(1)");
  expect(filter2).not.toContain("contrast(1)");

  if (EVIDENCE_DIR) {
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "03-brightness-plus-contrast.png"),
    });
  }

  await page.getByTestId("visual-reset").click();
  expect((await videoStyle(page)).filter).toBe("brightness(1) contrast(1)");
  expect(await contrast.inputValue()).toBe("100");

  if (EVIDENCE_DIR) {
    await page.screenshot({
      path: path.join(EVIDENCE_DIR, "04-reset-default.png"),
    });
  }
});
