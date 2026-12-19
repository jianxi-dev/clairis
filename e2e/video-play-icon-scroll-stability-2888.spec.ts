import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { switchPaneToEdit } from "./helpers/pane-mode";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const TINY = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

async function openEditVideo(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.addInitScript((b64) => {
    const DATA = `data:video/mp4;base64,${b64}`;
    const proto = HTMLMediaElement.prototype as any;
    const desc = Object.getOwnPropertyDescriptor(proto, "src")!;
    Object.defineProperty(proto, "src", {
      configurable: true,
      get: desc.get,
      set(v: string) {
        desc.set?.call(
          this,
          typeof v === "string" &&
            (v.startsWith("media://") || v.startsWith("asset:"))
            ? DATA
            : v,
        );
      },
    });
  }, TINY);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  const lines = Array.from(
    { length: 120 },
    (_, i) => `第 ${i} 行正文内容`,
  ).join("\n\n");
  const doc = `![clip](assets/clip.mp4)\n\n${lines}`;
  await page.evaluate(
    (c) => (window as any).__biaoyue_openFile__("/tmp/2888.md", c, "2888.md"),
    doc,
  );
  await switchPaneToEdit(page);
  await expect(page.locator("[data-media-pane] .art-state")).toBeVisible({
    timeout: 10000,
  });
  await page.waitForTimeout(500);
}

test("[#2888] 编辑态滚动时中央播放标识使用独立合成层并随视频同步移动", async ({
  page,
}) => {
  await openEditVideo(page);
  const state = await page.evaluate(() => {
    const mask = document.querySelector(
      "[data-media-pane] .art-mask",
    ) as HTMLElement;
    const icon = document.querySelector(
      "[data-media-pane] .art-state",
    ) as HTMLElement;
    const cs = getComputedStyle(mask);
    const iconCs = getComputedStyle(icon);
    return {
      transform: cs.transform,
      backface: cs.backfaceVisibility,
      willChange: cs.willChange,
      iconOpacity: iconCs.opacity,
      mediaEdit: document
        .querySelector("[data-media-pane]")
        ?.getAttribute("data-media-edit"),
      playerClass:
        document.querySelector("[data-media-pane] .art-video-player")
          ?.className ?? "",
    };
  });
  expect(state.mediaEdit).toBe("true");
  expect(state.transform).not.toBe("none");
  expect(state.backface).toBe("hidden");
  expect(state.willChange).toContain("transform");
  expect(state.willChange).toContain("opacity");
  expect(state.iconOpacity).toBe("0.8");
  expect(state.playerClass).toContain("art-mask-show");

  const scroller = page.locator(".cm-scroller").first();
  const before = await page.evaluate(() => {
    const icon = document
      .querySelector("[data-media-pane] .art-state")!
      .getBoundingClientRect();
    const player = document
      .querySelector("[data-media-pane]")!
      .getBoundingClientRect();
    return {
      iconY: icon.top,
      playerY: player.top,
      iconX: icon.left,
      playerX: player.left,
    };
  });
  await scroller.evaluate((el) => {
    el.scrollTop = 80;
  });
  await page.waitForTimeout(120);
  const after = await page.evaluate(() => {
    const icon = document
      .querySelector("[data-media-pane] .art-state")!
      .getBoundingClientRect();
    const player = document
      .querySelector("[data-media-pane]")!
      .getBoundingClientRect();
    const iconCs = getComputedStyle(
      document.querySelector("[data-media-pane] .art-state") as HTMLElement,
    );
    return {
      iconY: icon.top,
      playerY: player.top,
      iconX: icon.left,
      playerX: player.left,
      opacity: iconCs.opacity,
      maskClass:
        document.querySelector("[data-media-pane] .art-video-player")
          ?.className ?? "",
    };
  });
  const iconDelta = before.iconY - after.iconY;
  const playerDelta = before.playerY - after.playerY;
  expect(Math.abs(iconDelta - playerDelta)).toBeLessThanOrEqual(1);
  expect(
    Math.abs(before.iconX - before.playerX - (after.iconX - after.playerX)),
  ).toBeLessThanOrEqual(1);
  expect(after.opacity).toBe("0.8");
  expect(after.maskClass).toContain("art-mask-show");

  await scroller.evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.waitForTimeout(120);
  await expect(page.locator("[data-media-pane] .art-state")).toBeVisible();
  const back = await page.evaluate(() => {
    const icon = document
      .querySelector("[data-media-pane] .art-state")!
      .getBoundingClientRect();
    return {
      y: icon.top,
      opacity: getComputedStyle(
        document.querySelector("[data-media-pane] .art-state") as HTMLElement,
      ).opacity,
    };
  });
  expect(Math.abs(back.y - before.iconY)).toBeLessThanOrEqual(1);
  expect(back.opacity).toBe("0.8");
});
