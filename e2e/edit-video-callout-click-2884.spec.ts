import { test, expect } from "@playwright/test";
import { switchPaneToEdit } from "./helpers/pane-mode";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test("[#2884] 点击标注打开嵌套编辑器后，同文档嵌入视频覆盖层仍在占位处显示", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  const doc = "> [!NOTE] 标题\n> 内容\n\n![clip](assets/clip.mp4)\n\n正文";
  await page.evaluate(
    (c) => (window as any).__biaoyue_openFile__("/tmp/2884.md", c, "2884.md"),
    doc,
  );
  await switchPaneToEdit(page);
  const slot = page.locator(".cm-media-widget").first();
  await slot.waitFor({ timeout: 10000 });
  const pane = page.locator("[data-media-pane]").first();
  await pane.waitFor({ timeout: 10000 });
  const before = await slot.boundingBox();

  await page.locator(".cm-callout-content").first().click();
  await page
    .locator(".cm-callout-editor .cm-content")
    .first()
    .waitFor({ timeout: 5000 });
  await page.waitForTimeout(500);

  const box = await pane.boundingBox();
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThan(0);
  expect(Math.abs(box!.x - before!.x)).toBeLessThanOrEqual(2);
  expect(Math.abs(box!.y - before!.y)).toBeLessThanOrEqual(20);
  const left = await pane.evaluate((el) => (el as HTMLElement).style.left);
  expect(left).not.toBe("-99999px");
  await expect(page.locator("[data-media-pane] video").first()).toBeVisible();
});
