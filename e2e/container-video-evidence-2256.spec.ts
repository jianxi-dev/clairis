import { test, expect, type Page } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * #2256 证据采集：容器内嵌视频三态（标注 / 表格 / 分栏）+ 重建连续性。
 *
 * 产出 `.artifacts/2256/` 下截图与 state-coverage.json（≥4 态）。
 * 与 before 对照：before 图来自 origin/main（原生 <video> / 链接退化）。
 */

const OUT = ".artifacts/2256";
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

async function openDoc(page: Page, p: string, content: string): Promise<void> {
  await page.evaluate(
    ({ p, content }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(p, content, p.split("/").pop() ?? "");
      w.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { p, content },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

const states: Array<{
  state: string;
  screenshot: string;
  assertion: string;
}> = [];

function record(state: string, file: string, ok: boolean): void {
  states.push({
    state,
    screenshot: file,
    assertion: ok ? "passed" : "failed",
  });
}

test("[#2256][evidence] 采集容器视频状态覆盖", async ({ page }) => {
  await boot(page);

  // 态 1：标注内嵌视频挂 ArtPlayer。
  await openDoc(
    page,
    "/tmp/2256/e-callout.md",
    "> [!NOTE] 标题\n> ![clip](assets/clip.mp4)\n",
  );
  const calloutPlayer = page.locator("[data-media-pane] .art-video-player").first();
  await expect(calloutPlayer).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".cm-content video")).toHaveCount(0);
  await page.screenshot({ path: path.join(OUT, "01-callout-artplayer.png") });
  record("callout-artplayer", "01-callout-artplayer.png", true);

  // 态 2：表格单元格内嵌视频挂 ArtPlayer。
  await openDoc(
    page,
    "/tmp/2256/e-table.md",
    "| a | b |\n| --- | --- |\n| ![clip](assets/clip.mp4) | 文字 |",
  );
  const tablePlayer = page.locator("[data-media-pane] .art-video-player").first();
  await expect(tablePlayer).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".cm-content video")).toHaveCount(0);
  await page.screenshot({ path: path.join(OUT, "02-table-artplayer.png") });
  record("table-artplayer", "02-table-artplayer.png", true);

  // 态 3：分栏内嵌视频挂 ArtPlayer。
  await openDoc(
    page,
    "/tmp/2256/e-columns.md",
    "::: {.col-2}\n![clip](assets/clip.mp4)\n\n第二栏\n:::",
  );
  const colPlayer = page.locator("[data-media-pane] .art-video-player").first();
  await expect(colPlayer).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".cm-content video")).toHaveCount(0);
  await page.screenshot({ path: path.join(OUT, "03-columns-artplayer.png") });
  record("columns-artplayer", "03-columns-artplayer.png", true);

  // 态 4：重建连续性（起播 → 编辑相邻单元格 → 位置不重启）。
  await openDoc(
    page,
    "/tmp/2256/e-rebuild.md",
    "| a | b |\n| --- | --- |\n| ![clip](assets/clip.mp4) | 相邻文字 |",
  );
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });
  const btn = page.locator("[data-media-pane] .art-control-playAndPause").first();
  await btn.click();
  await expect
    .poll(
      async () =>
        await page.evaluate(
          () =>
            (
              document.querySelector(
                "[data-media-pane] .art-video-player video",
              ) as HTMLVideoElement | null
            )?.currentTime ?? 0,
        ),
      { timeout: 10000 },
    )
    .toBeGreaterThan(0.1);
  await page.screenshot({ path: path.join(OUT, "04-rebuild-playing.png") });
  const before = await page.evaluate(
    () =>
      (
        document.querySelector(
          "[data-media-pane] .art-video-player video",
        ) as HTMLVideoElement | null
      )?.currentTime ?? 0,
  );
  const cell = page.locator('.cm-table-cell-text[data-col="1"]').first();
  await cell.click();
  await page.keyboard.type("改", { delay: 10 });
  await page.waitForTimeout(300);
  const after = await page.evaluate(
    () =>
      (
        document.querySelector(
          "[data-media-pane] .art-video-player video",
        ) as HTMLVideoElement | null
      )?.currentTime ?? 0,
  );
  const continuous = after > 0 && Math.abs(after - before) < 0.6;
  await page.screenshot({ path: path.join(OUT, "05-rebuild-after.png") });
  record("rebuild-continuous", "05-rebuild-after.png", continuous);

  writeFileSync(
    path.join(OUT, "state-coverage.json"),
    JSON.stringify({ task: "2256", states }, null, 2),
  );
  expect(states.length).toBeGreaterThanOrEqual(4);
  expect(states.every((s) => s.assertion === "passed")).toBe(true);
});
