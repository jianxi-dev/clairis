import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { ICONS } from "../src/ui/icons";

const VISUAL_S: string | undefined = ICONS.visual?.s;
const IMAGE_S: string | undefined = ICONS.image?.s;
const ART = ".artifacts/1857";

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

function recordState(state: string, shot: string): void {
  execFileSync(
    "bash",
    [
      "scripts/cw-evidence.sh",
      "record-state",
      ART,
      "--state",
      state,
      "--screenshot",
      `${ART}/${shot}`,
      "--assertion",
      "passed",
    ],
    { stdio: "ignore" },
  );
}

async function openMedia(page: Page, file: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((p) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(p, "", p.split("/").pop() ?? p);
  }, file);
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });
}

async function withRealVideo(page: Page): Promise<void> {
  await page.waitForSelector(".art-video-player video", { timeout: 10000 });
  await page.evaluate((b64) => {
    const video = document.querySelector(
      ".art-video-player video",
    ) as HTMLVideoElement;
    video.src = `data:video/mp4;base64,${b64}`;
  }, TINY_MP4);
  await page.waitForFunction(
    () =>
      (document.querySelector(".art-video-player video") as HTMLVideoElement)
        ?.readyState >= 1,
    undefined,
    { timeout: 10000 },
  );
}

/** 读控制条「画面」按钮的内层 svg（ArtPlayer 自绘控件，innerHTML 注入）。 */
function visualIcon(page: Page) {
  return page.locator(".art-control[data-name='visual'] svg");
}

/** 读「画面」按钮 innerHTML 里第一个 path 的 d。 */
async function visualD(page: Page): Promise<string> {
  return (
    (await visualIcon(page).locator("path").first().getAttribute("d")) ?? ""
  );
}

test("[#1857] 画面按钮是 visual 图标（显示器 + 播放三角），非旧 image 图标", async ({
  page,
}) => {
  mkdirSync(ART, { recursive: true });
  await openMedia(page, "/Users/test/clip.mp4");
  await withRealVideo(page);
  await page.locator(".art-video-player").first().hover();
  await page.waitForTimeout(400);

  const icon = visualIcon(page);
  await expect(icon).toHaveCount(1);
  await expect(icon).toHaveAttribute("data-icon", "visual");

  const d = await visualD(page);
  expect(d.length, "画面图标缺形状").toBeGreaterThan(0);
  // 显示器外框 + 播放三角：单 s path 内含 3 条子路径（外框 / 底座 / 三角）。
  expect(d.split(/M/).length - 1, "画面图标应为 3 段子路径").toBe(3);
  expect(d).toContain("h17v11h-17z");
  expect(d).toContain("l4.5 2.25-4.5 2.25z");
  // 旧 image 图标（山与太阳）不得残留。
  expect(d, "画面按钮仍渲染旧 image 图标").not.toBe(IMAGE_S);
  expect(d, "画面按钮复用了 image 的 path").not.toContain("a1.4 1.4");

  await page.screenshot({ path: `${ART}/01-controls-visible.png` });
  recordState("01-controls-visible", "01-controls-visible.png");
});

test("[#1857] visual 图标与两套源逐字一致", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");

  // icons.ts 源（SSOT）与 icons.default.json 源逐字一致。
  const json = JSON.parse(
    readFileSync(
      path.resolve(process.cwd(), "src-tauri/src/resources/icons.default.json"),
      "utf8",
    ),
  ) as { items: Array<{ key: string; s?: string; d?: string }> };
  const jsonVisual = json.items.find((i) => i.key === "visual");
  expect(jsonVisual, "icons.default.json 缺 visual 项").toBeTruthy();
  expect(jsonVisual!.s, "两套源 visual.s 不一致").toBe(VISUAL_S);

  // 控制条实际渲染的 d 与 icons.ts 的 visual.s 逐字一致。
  const rendered = await visualD(page);
  expect(rendered, "控制条渲染与 icons.ts 不一致").toBe(VISUAL_S);

  await page.locator(".art-control[data-name='visual']").click();
  await expect(page.getByTestId("visual-panel")).toBeVisible({ timeout: 3000 });
  await page.screenshot({ path: `${ART}/02-visual-panel-open.png` });
  recordState("02-visual-panel-open", "02-visual-panel-open.png");
});

test("[#1857] visual 与 video 文件类型图标 path 不同（不同概念不复用）", async ({
  page,
}) => {
  await openMedia(page, "/Users/test/clip.mp4");

  expect(VISUAL_S, "icons.ts 缺 visual 概念").toBeTruthy();
  const rendered = await visualD(page);
  expect(rendered, "visual 复用了 video 文件型 path").not.toBe(ICONS.video.s);
  // 两源也分别与 video 不同。
  expect(VISUAL_S, "icons.ts visual 复用了 video path").not.toBe(ICONS.video.s);
  const json = JSON.parse(
    readFileSync(
      path.resolve(process.cwd(), "src-tauri/src/resources/icons.default.json"),
      "utf8",
    ),
  ) as { items: Array<{ key: string; s?: string }> };
  const jsonVideo = json.items.find((i) => i.key === "video");
  expect(jsonVideo!.s).not.toBe(VISUAL_S);

  await page.screenshot({ path: `${ART}/03-controls-hidden.png` });
  recordState("03-controls-hidden", "03-controls-hidden.png");
});

test("[#1857] 关闭重开控制条后仍为新图标（无旧图标残留）", async ({ page }) => {
  await openMedia(page, "/Users/test/clip.mp4");
  await withRealVideo(page);

  const before = await visualD(page);
  expect(before, "重开前画面图标应为 visual").toBe(VISUAL_S);

  // 关闭画面浮层（若开）→ 切走再切回页签，强制控制条重建。
  await page.locator(".art-control[data-name='visual']").click();
  await expect(page.getByTestId("visual-panel")).toBeVisible({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/Users/test/clip2.mp4", "", "clip2.mp4");
  });
  await page.locator(".art-video-player").first().waitFor({ timeout: 10000 });
  await withRealVideo(page);

  const icon = visualIcon(page);
  await expect(icon).toHaveAttribute("data-icon", "visual");
  const after = await visualD(page);
  expect(after, "重开后图标变化").toBe(VISUAL_S);
  expect(after, "重开后残留旧 image 图标").not.toBe(IMAGE_S);

  await page.screenshot({ path: `${ART}/04-reopened.png` });
  recordState("04-reopened", "04-reopened.png");
});
