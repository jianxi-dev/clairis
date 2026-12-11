import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mkdirSync } from "node:fs";

/**
 * #2254 编辑态视频块挂 ArtPlayer（占位 + 覆盖层）。
 *
 * 契约（design.md 方案 c）：
 * - 编辑态 `![alt](x.mp4)` 出占位容器（data-media-slot / data-media-src /
 *   data-media-from），播放器由 MediaPlayerHost 的 embedded 分支覆盖；
 * - 原生 `<video>` 控件节点数 = 0；
 * - 键入、装饰重建、模式切换后播放不重启（currentTime 不变）；
 * - 非 Tauri 环境出占位 poster，不崩溃、不白屏。
 *
 * media:// 在 mock 浏览器无处理器，重写为内置 tiny.mp4 的 data URL 才能真播放。
 */

const OUT = ".artifacts/2254";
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
  mode: "edit" | "preview" = "edit",
): Promise<void> {
  await page.evaluate(
    ({ docPath, content, mode }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(docPath, content, docPath.split("/").pop() ?? "");
      w.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { docPath, content, mode },
  );
}

/** 读编辑态覆盖层播放器的可观测状态（限定编辑态正文流，排除预览态占位）。 */
async function readEditPlayer(
  page: Page,
): Promise<{ currentTime: number; paused: boolean; artCount: number }> {
  return page.evaluate(() => {
    const art = document.querySelectorAll(
      "[data-media-pane] .art-video-player",
    );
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

/** 编辑态占位对应的覆盖层播放器：宿主 data-media-pane = 格 id。 */
function editPlayer(page: Page) {
  return page.locator("[data-media-pane] .art-video-player").first();
}

/** 经控制条播放键起播（#2254：画面区域交回占位做选中，播放走控制条）。 */
async function startPlayback(page: Page): Promise<void> {
  const btn = page.locator(
    "[data-media-pane] .art-control-playAndPause",
  );
  await btn.waitFor({ timeout: 10000 });
  await btn.click();
}

test("[#2254] 编辑态视频块挂 ArtPlayer 覆盖层，原生 video 节点数 = 0", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "/tmp/2254/doc.md", "![clip](assets/clip.mp4)\n");
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  // 占位容器存在，带注册所需 data 属性。
  const slot = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(slot).toHaveCount(1);
  await expect(slot).toHaveAttribute("data-media-src", /media:\/\//);
  await expect(slot).toHaveAttribute("data-media-slot", /.+/);
  await expect(slot).toHaveAttribute("data-media-from", "0");

  // ArtPlayer 覆盖层挂载（embedded 分支：播放列表控件存在；#2455 后宽度档内嵌态隐藏）。
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await expect(player).toBeVisible({ timeout: 10000 });
  await expect(
    page.locator("[data-media-pane] .art-control[data-name='playlist']"),
  ).toHaveCount(1);

  // 正文流内不再有原生 <video>（第二套引擎）。
  await expect(page.locator(".cm-content video")).toHaveCount(0);
  // 覆盖层内的 video 是 ArtPlayer 自己的（允许存在）。
  await expect(player.locator("video")).toHaveCount(1);
});

test("[#2254] 键入后播放位置严格等于键入前（不重置、不暂停）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2254/typing.md",
    "第一行正文\n\n![clip](assets/clip.mp4)\n\n最后一行\n",
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });

  // 起播并推进到 > 0.1s（经控制条播放键）。
  await startPlayback(page);
  await expect
    .poll(async () => (await readEditPlayer(page)).currentTime, {
      timeout: 10000,
    })
    .toBeGreaterThan(0.1);
  const before = (await readEditPlayer(page)).currentTime;

  // 在相邻行键入：视频块业务内容不变，占位 DOM 不重建。
  await page.locator(".cm-line").first().click();
  await page.keyboard.type("新增文字", { delay: 10 });
  await page.waitForTimeout(300);

  const after = await readEditPlayer(page);
  expect(after.currentTime).toBeGreaterThan(0);
  expect(Math.abs(after.currentTime - before)).toBeLessThan(0.6);
  expect(after.paused).toBe(false);
  // 编辑态占位仍在，覆盖层仍挂（未重挂）。
  await expect(
    page.locator('.cm-media-widget[data-media-kind="video"]'),
  ).toHaveCount(1);
  await expect(editPlayer(page)).toBeVisible();
});

test("[#2254] 预览↔编辑模式切换后播放不中断、位置不变", async ({ page }) => {
  await boot(page);
  await openDoc(page, "/tmp/2254/mode.md", "![clip](assets/clip.mp4)\n");
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await player.waitFor({ timeout: 10000 });

  await startPlayback(page);
  await expect
    .poll(async () => (await readEditPlayer(page)).currentTime, {
      timeout: 10000,
    })
    .toBeGreaterThan(0.1);
  const before = (await readEditPlayer(page)).currentTime;

  // 切预览再切回编辑：播放器源不变，位置延续。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);

  const after = await readEditPlayer(page);
  expect(after.currentTime).toBeGreaterThan(0);
  expect(Math.abs(after.currentTime - before)).toBeLessThan(0.6);
  // 切回编辑态后占位与覆盖层都在，位置延续。
  await expect(
    page.locator('.cm-media-widget[data-media-kind="video"]'),
  ).toHaveCount(1);
  await expect(editPlayer(page)).toBeVisible();
});

test("[#2254] 同格两个视频块各持一个播放器（slotKey 区分，互不覆盖）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(
    page,
    "/tmp/2254/multi.md",
    "![a](assets/a.mp4)\n\n![b](assets/b.mp4)\n",
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await expect(page.locator("[data-media-pane] .art-video-player")).toHaveCount(
    2,
    { timeout: 10000 },
  );
  await expect(page.locator(".cm-content video")).toHaveCount(0);
});

test("[#2254] 非 Tauri 环境出占位 poster，不崩溃、不白屏", async ({ page }) => {
  // 只注入 store 桥（不含 __TAURI_INTERNALS__）：模拟浏览器 dev，media:// 不可用。
  await page.addInitScript(`
    window.__biaoyue_store__ = null;
    window.__biaoyue_openFile__ = function (path, content, title) {
      if (!window.__biaoyue_store__) return false;
      var store = window.__biaoyue_store__.getState();
      store.openFile(path, content);
      store.addRecentFile(path, title || path.split("/").pop());
      return true;
    };
  `);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/2254/notauri.md",
      "![clip](assets/clip.mp4)\n",
      "notauri.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  // 占位 poster 仍在（A-1.5：poster 节点数 = 1）；无 ArtPlayer 覆盖层；无原生 video。
  await expect(
    page.locator('.cm-media-widget[data-media-kind="video"] [data-media-poster="true"]'),
  ).toHaveCount(1);
  await expect(page.locator(".cm-content video")).toHaveCount(0);
  await expect(page.locator("[data-media-pane] .art-video-player")).toHaveCount(
    0,
  );
  // 页面未崩溃：正文可见。
  await expect(page.locator(".cm-content")).toBeVisible();
});
