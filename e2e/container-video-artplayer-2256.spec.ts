import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mkdirSync } from "node:fs";

/**
 * #2256 容器内嵌视频同引擎（标注 / 表格单元格 / 分栏）。
 *
 * 契约（design.md D2）：
 * - 容器内的 MD 视频不再造原生 `<video>`，改出与顶层视频块同形的占位，
 *   由 MediaPlayerHost 的 embedded 分支挂 ArtPlayer 覆盖层；
 * - 原生 `<video>` 控件节点数 = 0；ArtPlayer 控制条节点数 ≥ 1；
 * - 容器内容重建（编辑相邻文字）后播放不重启。
 *
 * media:// 在 mock 浏览器无处理器，重写为内置 tiny.mp4 的 data URL 才能真播放。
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

async function openDoc(
  page: Page,
  docPath: string,
  content: string,
): Promise<void> {
  await page.evaluate(
    ({ docPath, content }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(docPath, content, docPath.split("/").pop() ?? "");
      w.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { docPath, content },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

/** 经控制条播放键起播。 */
async function startPlayback(page: Page): Promise<void> {
  const btn = page.locator("[data-media-pane] .art-control-playAndPause").first();
  await btn.waitFor({ timeout: 10000 });
  await btn.click();
}

async function readPlayer(page: Page): Promise<{
  currentTime: number;
  paused: boolean;
  artCount: number;
}> {
  return page.evaluate(() => {
    const art = document.querySelectorAll("[data-media-pane] .art-video-player");
    const video = document.querySelector(
      "[data-media-pane] .art-video-player video",
    ) as HTMLVideoElement | null;
    return {
      currentTime: video?.currentTime ?? 0,
      paused: video?.paused ?? true,
      artCount: art.length,
    };
  });
}

test("[#2256] 标注内嵌视频挂 ArtPlayer，原生 video 节点数 = 0", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2256/callout.md",
    "> [!NOTE] 标题\n> ![clip](assets/clip.mp4)\n",
  );

  const slot = page.locator(
    '.cm-callout-content [data-media-kind="video"]',
  );
  await expect(slot).toHaveCount(1);
  await expect(slot).toHaveAttribute("data-media-src", /media:\/\//);
  await expect(slot).toHaveAttribute("data-media-slot", /.+/);

  const player = page.locator("[data-media-pane] .art-video-player").first();
  await expect(player).toBeVisible({ timeout: 10000 });
  await expect(
    page.locator("[data-media-pane] .art-control[data-name='playlist']"),
  ).toHaveCount(1);
  // 正文流内不再有原生 video。
  await expect(page.locator(".cm-content video")).toHaveCount(0);
  await expect(player.locator("video")).toHaveCount(1);
});

test("[#2256] 表格单元格内嵌视频挂 ArtPlayer，原生 video 节点数 = 0", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2256/table.md",
    "| a | b |\n| --- | --- |\n| ![clip](assets/clip.mp4) | 文字 |",
  );

  const slot = page.locator(
    '.cm-table-cell-text [data-media-kind="video"]',
  );
  await expect(slot).toHaveCount(1);
  await expect(slot).toHaveAttribute("data-media-src", /media:\/\//);

  const player = page.locator("[data-media-pane] .art-video-player").first();
  await expect(player).toBeVisible({ timeout: 10000 });
  // A-2.2：ArtPlayer 控制条节点数 = 1。
  await expect(
    page.locator("[data-media-pane] .art-control[data-name='playlist']"),
  ).toHaveCount(1);
  await expect(page.locator(".cm-content video")).toHaveCount(0);

  // 覆盖层与占位几何对齐（≤2px 漂移）。
  const drift = await page.evaluate(() => {
    const slot = document.querySelector(
      '.cm-table-cell-text [data-media-kind="video"]',
    ) as HTMLElement | null;
    const pane = document.querySelector("[data-media-pane]") as HTMLElement | null;
    if (!slot || !pane) return Infinity;
    const a = slot.getBoundingClientRect();
    const b = pane.getBoundingClientRect();
    return Math.max(
      Math.abs(a.left - b.left),
      Math.abs(a.top - b.top),
      Math.abs(a.width - b.width),
      Math.abs(a.height - b.height),
    );
  });
  expect(drift).toBeLessThanOrEqual(2);
});

test("[#2256] 分栏内嵌视频挂 ArtPlayer，原生 video 节点数 = 0", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2256/columns.md",
    "::: {.col-2}\n![clip](assets/clip.mp4)\n\n第二栏\n:::",
  );

  const slot = page.locator('.cm-column-body [data-media-kind="video"]');
  await expect(slot).toHaveCount(1);
  await expect(slot).toHaveAttribute("data-media-src", /media:\/\//);

  const player = page.locator("[data-media-pane] .art-video-player").first();
  await expect(player).toBeVisible({ timeout: 10000 });
  // A-2.2：ArtPlayer 控制条节点数 = 1。
  await expect(
    page.locator("[data-media-pane] .art-control[data-name='playlist']"),
  ).toHaveCount(1);
  await expect(page.locator(".cm-content video")).toHaveCount(0);
});

test("[#2256] 容器视频重建（编辑相邻文字）后播放不重启", async ({ page }) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2256/rebuild.md",
    "| a | b |\n| --- | --- |\n| ![clip](assets/clip.mp4) | 相邻文字 |",
  );
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });

  await startPlayback(page);
  await expect
    .poll(async () => (await readPlayer(page)).currentTime, { timeout: 10000 })
    .toBeGreaterThan(0.1);
  const before = (await readPlayer(page)).currentTime;

  // 点击相邻单元格进入编辑并键入：表格重建，视频块业务内容不变。
  const cell = page.locator('.cm-table-cell-text[data-col="1"]').first();
  await cell.click();
  await page.keyboard.type("改", { delay: 10 });
  await page.waitForTimeout(300);

  const after = await readPlayer(page);
  expect(after.currentTime).toBeGreaterThan(0);
  expect(Math.abs(after.currentTime - before)).toBeLessThan(0.6);
  expect(after.paused).toBe(false);
  // 占位与覆盖层都还在（未重挂）。
  await expect(
    page.locator('.cm-table-cell-text [data-media-kind="video"]'),
  ).toHaveCount(1);
  await expect(player).toBeVisible();
});

test("[#2256] 标注重建（编辑相邻行）后播放不重启", async ({ page }) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2256/callout-rebuild.md",
    "> [!NOTE] 标题\n> 第一行文字\n> ![clip](assets/clip.mp4)\n> 第三行文字\n",
  );
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });
  await startPlayback(page);
  await expect
    .poll(async () => (await readPlayer(page)).currentTime, { timeout: 10000 })
    .toBeGreaterThan(0.1);
  const before = (await readPlayer(page)).currentTime;

  // 打开标注就地编辑器，在视频相邻行键入：容器内容重建，视频块业务内容不变。
  await page.locator(".cm-callout-content").first().click();
  const nested = page.locator(".cm-callout-editor .cm-content").first();
  await nested.waitFor({ timeout: 5000 });
  await nested.click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("改", { delay: 10 });
  await page.waitForTimeout(400);

  const after = await readPlayer(page);
  expect(after.currentTime).toBeGreaterThan(before);
  expect(after.paused).toBe(false);
  await expect(player).toBeVisible();
});

test("[#2256] 分栏重建（编辑相邻栏）后播放不重启", async ({ page }) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2256/columns-rebuild.md",
    "::: {.col-2}\n![clip](assets/clip.mp4)\n\n第二栏文字\n:::",
  );
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });
  await startPlayback(page);
  await expect
    .poll(async () => (await readPlayer(page)).currentTime, { timeout: 10000 })
    .toBeGreaterThan(0.1);
  const before = (await readPlayer(page)).currentTime;

  // 点击第二栏打开就地编辑器并键入：分栏重建，视频块业务内容不变。
  await page.locator('.cm-column[data-col="1"] .cm-column-body').first().click();
  const nested = page.locator(".cm-column-editor .cm-content").first();
  await nested.waitFor({ timeout: 5000 });
  await nested.click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("改", { delay: 10 });
  await page.waitForTimeout(400);

  const after = await readPlayer(page);
  expect(after.currentTime).toBeGreaterThan(before);
  expect(after.paused).toBe(false);
  await expect(player).toBeVisible();
});

test("[#2256] 标注就地编辑器内键入不重启播放（嵌套编辑器覆盖）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2256/nested.md",
    "> [!NOTE] 标题\n> 第一行文字\n> ![clip](assets/clip.mp4)\n> 第三行文字\n",
  );
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });
  await startPlayback(page);
  await expect
    .poll(async () => (await readPlayer(page)).currentTime, { timeout: 10000 })
    .toBeGreaterThan(0.1);
  const before = (await readPlayer(page)).currentTime;

  // 打开标注内容的就地编辑器（嵌套 CM6 视图），在视频附近键入。
  await page.locator(".cm-callout-content").first().click();
  const nested = page.locator(".cm-callout-editor .cm-content").first();
  await nested.waitFor({ timeout: 5000 });
  await nested.click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("新增", { delay: 10 });
  await page.waitForTimeout(400);

  const after = await readPlayer(page);
  // 位置连续推进（未重置、未暂停）。
  expect(after.currentTime).toBeGreaterThan(before);
  expect(after.paused).toBe(false);
  await expect(player).toBeVisible();
});

test("[#2256] 三个容器路径同格共存，各持一个播放器", async ({ page }) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2256/multi.md",
    [
      "> [!NOTE] 标注",
      "> ![a](assets/a.mp4)",
      "",
      "::: {.col-2}",
      "![b](assets/b.mp4)",
      "",
      "第二栏",
      ":::",
      "",
      "| c | d |",
      "| --- | --- |",
      "| ![c](assets/c.mp4) | 文字 |",
    ].join("\n"),
  );
  await expect(
    page.locator("[data-media-pane] .art-video-player"),
  ).toHaveCount(3, { timeout: 10000 });
  await expect(page.locator(".cm-content video")).toHaveCount(0);
});
