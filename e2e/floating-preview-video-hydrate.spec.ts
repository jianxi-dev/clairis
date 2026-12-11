import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * #2255：悬浮预览窗内嵌 MD 视频 hydrate。
 *
 * 悬浮窗的 markdown 分支此前只 dangerouslySetInnerHTML，渲染器出的
 * `.preview-media-slot` 占位永久停留（无播放器、无首帧）。修复后与格内预览
 * 共用 hydratePreviewMediaSlots：占位注册到常驻 VideoPlayer（embedded=true）。
 *
 * 断言走真实行为：真实打开文档 → 真实唤出悬浮窗 → 真实读 ArtPlayer 控制条 /
 * 占位残留数 / <video>.currentTime；关闭后播放器实例与 DOM 节点归零。
 */

const ART = ".artifacts/2255";
mkdirSync(ART, { recursive: true });

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

const DOC_PATH = "/tmp/fp2255/doc.md";
const DOC_CONTENT = "# 悬浮窗视频\n\n![clip](assets/clip.mp4)\n";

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
  await page.addInitScript(
    ({ p, c }) => {
      const internals = (window as unknown as Record<string, any>)
        .__TAURI_INTERNALS__;
      const original = internals.invoke;
      internals.invoke = function (cmd: string, args: Record<string, unknown>) {
        if (cmd === "open_file_direct" && args?.path === p) {
          return Promise.resolve({ content: c, path: p, file_size: c.length });
        }
        return original.call(this, cmd, args);
      };
    },
    { p: DOC_PATH, c: DOC_CONTENT },
  );
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openPreview(page: Page): Promise<void> {
  await page.evaluate(
    (p: string) => {
      const st = (window as unknown as Record<string, any>).__biaoyue_store__;
      st.getState().openPreview({
        path: p,
        title: p.split("/").pop(),
        x: 400,
        y: 100,
        w: 420,
        h: 360,
        flippedX: false,
        flippedY: false,
        source: "tab",
        narrow: false,
      });
    },
    DOC_PATH,
  );
  await page
    .locator('[data-testid="floating-preview"]')
    .waitFor({ timeout: 3000 });
}

/** 占位残留：未 hydrate 的 `.preview-media-slot`（无 data-media-slot-mounted 标记）。 */
function unhydratedSlots(page: Page) {
  return page.locator(
    '[data-testid="floating-preview"] .preview-media-slot:not([data-media-slot-mounted])',
  );
}

test("[#2255] 悬浮窗内嵌 MD 视频挂 ArtPlayer（embedded）且占位残留为 0", async ({
  page,
}) => {
  await boot(page);
  await openPreview(page);

  const player = page.locator(
    '[data-testid="floating-preview"] .art-video-player',
  );
  await expect(player).toHaveCount(1, { timeout: 10000 });
  // ArtPlayer 挂载代理：播放列表控件（#2455 后宽度档内嵌态隐藏）
  await expect(
    page.locator(
      '[data-testid="floating-preview"] .art-control[data-name="playlist"]',
    ),
  ).toHaveCount(1);
  // 层级 2 可见性：播放器在浮层内真实占位（非 display:none / 零尺寸）
  const box = (await player.boundingBox())!;
  expect(box.width).toBeGreaterThan(0);
  expect(box.height).toBeGreaterThan(0);
  const visibility = await player.evaluate((el) => {
    const s = getComputedStyle(el);
    return { display: s.display, visibility: s.visibility, opacity: s.opacity };
  });
  expect(visibility.display).not.toBe("none");
  expect(visibility.visibility).not.toBe("hidden");
  expect(Number(visibility.opacity)).toBeGreaterThan(0);
  // A-3.1：占位 div 残留数严格等于 0
  await expect(unhydratedSlots(page)).toHaveCount(0);
  // 正文流内不再有裸 <video>（第二套引擎）
  await expect(
    page.locator(
      '[data-testid="floating-preview"] .preview-content > video',
    ),
  ).toHaveCount(0);
  await page.screenshot({ path: `${ART}/02-open-hydrated.png` });
});

test("[#2255] 点击播放后 currentTime > 0（可播放，不是只有控件）", async ({
  page,
}) => {
  await boot(page);
  await openPreview(page);

  const player = page.locator(
    '[data-testid="floating-preview"] .art-video-player',
  );
  await player.waitFor({ timeout: 10000 });
  const box = (await player.boundingBox())!;
  // #1862：单击画面不切播放，右键切播放/暂停
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, {
    button: "right",
  });
  const video = page.locator(
    '[data-testid="floating-preview"] .art-video-player video',
  );
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime), {
      timeout: 10000,
    })
    .toBeGreaterThan(0);
});

test("[#2255] 关闭后播放器实例与 DOM 归零，重开仍可用", async ({ page }) => {
  await boot(page);
  await openPreview(page);
  await page
    .locator('[data-testid="floating-preview"] .art-video-player')
    .waitFor({ timeout: 10000 });

  await page.locator('[data-testid="preview-close"]').click();
  await expect(page.locator('[data-testid="floating-preview"]')).toHaveCount(
    0,
    { timeout: 2000 },
  );
  // 无泄漏：播放器实例（Artplayer.instances）与 video 节点均为 0
  // 无泄漏：播放器实例（Artplayer.instances）与浮层内 video 节点均为 0。
  // （VideoPlayer 的隐藏取帧 video 挂在 body，不计入浮层泄漏。）
  const afterClose = await page.evaluate(() => ({
    instances: (window as unknown as { Artplayer?: { instances: unknown[] } })
      .Artplayer?.instances?.length ?? 0,
    videos: document.querySelectorAll(
      '[data-testid="floating-preview"] video',
    ).length,
  }));
  expect(afterClose.instances).toBe(0);
  expect(afterClose.videos).toBe(0);
  await page.screenshot({ path: `${ART}/03-closed.png` });

  await openPreview(page);
  await expect(
    page.locator('[data-testid="floating-preview"] .art-video-player'),
  ).toHaveCount(1, { timeout: 10000 });
  await expect(unhydratedSlots(page)).toHaveCount(0);
  await page.screenshot({ path: `${ART}/04-reopened.png` });
});

test("[#2255] 独立视频文件悬浮窗行为不变（仍挂 VideoPlayer）", async ({
  page,
}) => {
  await boot(page);
  await page.evaluate(() => {
    const st = (window as unknown as Record<string, any>).__biaoyue_store__;
    st.getState().openPreview({
      path: "/tmp/fp2255/assets/clip.mp4",
      title: "clip.mp4",
      x: 400,
      y: 100,
      w: 420,
      h: 360,
      flippedX: false,
      flippedY: false,
      source: "tab",
      narrow: false,
    });
  });
  const win = page.locator('[data-testid="floating-preview"]');
  await win.locator(".art-video-player").waitFor({ timeout: 10000 });
  await expect(
    win.locator(".art-control[data-name='playlist']"),
  ).toHaveCount(1);
});
