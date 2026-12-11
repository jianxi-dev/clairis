import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { mkdirSync } from "node:fs";

/**
 * #1863 / #1837：悬浮小窗与 MD 内嵌统一 VideoPlayer（embedded=true），
 * 悬浮窗显示当前源并在当前播放位置续播（不停留在捕获 url 的首帧）。
 *
 * 断言走真实行为：真实打开文档 / 真实唤出悬浮窗 / 真实读 <video>.src 与 currentTime。
 * embedded=true 的可观测代理：播放列表控件（`data-name='playlist'`）在 embedded
 * 与独立页签均注册，故改用「正文流内无裸 <video>」+ 共享菜单控件证明统一挂载。
 * #2455 后宽度档控件（`data-name='width'`）改由独立页签保留，内嵌态为 0。
 */

const OUT = ".artifacts/1863";
mkdirSync(OUT, { recursive: true });

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");

/** media:// / asset: 在 mock 浏览器无处理器，重写为内置 tiny.mp4 的 data URL 才能真播放。 */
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
  mode: "edit" | "preview" = "preview",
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

async function openPreview(page: Page, path: string): Promise<void> {
  await page.evaluate((p) => {
    const st = window as unknown as Record<string, any>;
    st.__biaoyue_store__.getState().openPreview({
      path: p,
      title: p.split("/").pop(),
      x: 400,
      y: 100,
      w: 360,
      h: 300,
      flippedX: false,
      flippedY: false,
      source: "rail",
      narrow: false,
    });
  }, path);
  await page
    .locator('[data-testid="floating-preview"]')
    .waitFor({ timeout: 3000 });
}

/** 读播放器当前源的 src 与 currentTime（真实 <video> 元素）。 */
async function readPlayerState(
  page: Page,
  scope: string,
): Promise<{ src: string; currentTime: number; paused: boolean }> {
  return page.evaluate((sel) => {
    const video = document.querySelector(
      `${sel} .art-video-player video`,
    ) as HTMLVideoElement | null;
    if (!video) return { src: "", currentTime: 0, paused: true };
    return {
      src: video.getAttribute("src") ?? video.src ?? "",
      currentTime: video.currentTime,
      paused: video.paused,
    };
  }, scope);
}

/** 读 ArtPlayer 实例的 url（未被 mock 的 src 重写影响，用于判定「当前源」）。 */
async function readArtUrl(page: Page, scope: string): Promise<string> {
  return page.evaluate((sel) => {
    const slot = document.querySelector(
      `${sel} [data-media-src]`,
    ) as HTMLElement | null;
    return slot?.dataset.mediaSrc ?? "";
  }, scope);
}

test("[#1863] MD 内嵌视频挂 VideoPlayer 且 embedded=true", async ({ page }) => {
  await boot(page);
  await openDoc(page, "/tmp/emb/doc.md", "![clip](assets/clip.mp4)\n");
  await page.locator(".preview-content").waitFor({ timeout: 10000 });

  // 统一引擎：内嵌视频注册到常驻 VideoPlayer（ArtPlayer），不再有裸 <video>
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await expect(player).toBeVisible({ timeout: 10000 });
  // #2455：宽度档控件内嵌态隐藏（独立页签保留），故此处节点数为 0
  await expect(
    page.locator("[data-media-pane] .art-control[data-name='width']"),
  ).toHaveCount(0);
  // 共享能力：播放列表 / 字幕 / 倍速菜单控件齐备
  await expect(
    page.locator("[data-media-pane] .art-control[data-name='playlist']"),
  ).toHaveCount(1);
  await expect(
    page.locator("[data-media-pane] .art-control[data-name='subtitle']"),
  ).toHaveCount(1);
  // 正文流内不再有裸 <video>（第二套引擎）
  await expect(page.locator(".preview-content video")).toHaveCount(0);
});

test("[#1837] 悬浮窗挂 VideoPlayer embedded=true 且显示当前源", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "/tmp/emb/doc.md", "![clip](assets/clip.mp4)\n");
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  // 内嵌先挂播放器（真实播放源注册）
  await page.locator("[data-media-pane] .art-video-player").first().waitFor();

  await openPreview(page, "/tmp/emb/assets/clip.mp4");
  const win = page.locator('[data-testid="floating-preview"]');
  const player = win.locator(".art-video-player");
  await expect(player).toHaveCount(1);
  // #2455：悬浮窗同属 embedded 分支，宽度档控件隐藏
  await expect(win.locator(".art-control[data-name='width']")).toHaveCount(0);

  // 显示当前源：悬浮窗标题栏的预览路径 = 当前文件
  expect(await win.getAttribute("data-preview-path")).toContain("clip.mp4");
  // 播放器已挂真实 <video>（mock 下 src 被重写为可播放 data URL）
  const st = await readPlayerState(page, '[data-testid="floating-preview"]');
  expect(st.src).not.toBe("");
});

test("[#1837] 悬浮窗跟随当前源与播放位置（currentTime > 0.1）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "/tmp/emb/doc.md", "![clip](assets/clip.mp4)\n");
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  const inline = page.locator("[data-media-pane] .art-video-player").first();
  await inline.waitFor();

  // 推进内嵌播放器到 > 0.1s：#1862 单击画面不再播放，改用右键切播放。
  const ib = (await inline.boundingBox())!;
  await page.mouse.click(ib.x + ib.width / 2, ib.y + ib.height / 2, {
    button: "right",
  });
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (
              document.querySelector(
                "[data-media-pane] .art-video-player video",
              ) as HTMLVideoElement
            )?.currentTime ?? 0,
        ),
      { timeout: 10000 },
    )
    .toBeGreaterThan(0.1);

  await openPreview(page, "/tmp/emb/assets/clip.mp4");
  const win = page.locator('[data-testid="floating-preview"]');
  await win.locator(".art-video-player").waitFor();

  // 悬浮窗重开后仍在当前位置续播（不回落到 0.1s 首帧）
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (
              document.querySelector(
                '[data-testid="floating-preview"] .art-video-player video',
              ) as HTMLVideoElement
            )?.currentTime ?? 0,
        ),
      { timeout: 8000 },
    )
    .toBeGreaterThan(0.1);

  const dir = process.env.EVIDENCE_DIR;
  if (dir) {
    await page.screenshot({ path: `${dir}/embedded-unify-following.png` });
  }
});

test("[#1837] 关闭悬浮窗重开仍等于当前源与当前位置（无旧捕获 url 残留）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "/tmp/emb/doc.md", "![clip](assets/clip.mp4)\n");
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await page.locator("[data-media-pane] .art-video-player").first().waitFor();

  // 推进内嵌播放器位置：#1862 单击画面不再播放，改用右键切播放。
  const inline2 = page.locator("[data-media-pane] .art-video-player").first();
  const ib2 = (await inline2.boundingBox())!;
  await page.mouse.click(ib2.x + ib2.width / 2, ib2.y + ib2.height / 2, {
    button: "right",
  });
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (
              document.querySelector(
                "[data-media-pane] .art-video-player video",
              ) as HTMLVideoElement
            )?.currentTime ?? 0,
        ),
      { timeout: 10000 },
    )
    .toBeGreaterThan(0.1);

  await openPreview(page, "/tmp/emb/assets/clip.mp4");
  const win = page.locator('[data-testid="floating-preview"]');
  await win.locator(".art-video-player").waitFor();
  // 等续播位置生效（订阅 → initialTime → seek）
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (
              document.querySelector(
                '[data-testid="floating-preview"] .art-video-player video',
              ) as HTMLVideoElement
            )?.currentTime ?? 0,
        ),
      { timeout: 8000 },
    )
    .toBeGreaterThan(0.1);
  const before = await readPlayerState(
    page,
    '[data-testid="floating-preview"]',
  );
  expect(before.currentTime).toBeGreaterThan(0.1);

  // 关闭再重开
  await page.locator('[data-testid="preview-close"]').click();
  await expect(win).toHaveCount(0, { timeout: 2000 });
  await openPreview(page, "/tmp/emb/assets/clip.mp4");
  await page
    .locator('[data-testid="floating-preview"] .art-video-player')
    .waitFor();
  await expect
    .poll(
      async () =>
        page.evaluate(
          () =>
            (
              document.querySelector(
                '[data-testid="floating-preview"] .art-video-player video',
              ) as HTMLVideoElement
            )?.currentTime ?? 0,
        ),
      { timeout: 8000 },
    )
    .toBeGreaterThan(0.1);

  const after = await readPlayerState(page, '[data-testid="floating-preview"]');
  expect(after.src).toBe(before.src);
  expect(after.currentTime).toBeGreaterThan(0.1);
});
