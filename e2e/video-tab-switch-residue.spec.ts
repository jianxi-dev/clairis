import { test, expect, type Page } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * round-10 真机反馈回归：「预览/编辑切换多次后点击其他页签，视频画面显示」。
 *
 * 覆盖层宿主 `[data-media-pane]` 是常驻挂载的：源被 minimize（切走媒体 tab /
 * 切到其他文档）后元素仍在 DOM，只是被写成 `left:-99999px` 屏外。本 spec
 * 在多次模式切换后切到无视频文档，断言所有宿主仍屏外——若失败即复现
 * 「视频画面显示在其他页签」。
 *
 * 输出截图到 `.artifacts/r10-video-tab-switch/`。
 */

const OUT = ".artifacts/r10-video-tab-switch";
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
  content: string,
  mode: "edit" | "preview",
  name: string,
): Promise<void> {
  await page.evaluate(
    ({ content, mode, name }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(`/tmp/r10tab/${name}.md`, content, `${name}.md`);
      w.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { content, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
  // 长文档里视频块可能在视口外（CM6 虚拟化 → 覆盖层屏外是正确行为），
  // 只等挂载不要求可见。
  await page
    .locator("[data-media-pane] .art-video-player")
    .first()
    .waitFor({ timeout: 10000, state: "attached" });
}

/** 打开第二份无视频文档（markdown 默认预览模式），并等其页签渲染。 */
async function openDocB(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/r10tab/doc-b.md",
      "第二份文档正文\n",
      "doc-b.md",
    );
  });
  await page
    .locator(".preview-content, [data-testid='tab-title']")
    .first()
    .waitFor({ timeout: 10000 });
}

/** 断言所有媒体宿主屏外（文档 B 无视频，任何覆盖层都不得显示）。 */
async function expectAllHostsOffscreen(page: Page): Promise<void> {
  const hosts = page.locator("[data-media-pane]");
  const count = await hosts.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await expect(hosts.nth(i)).toHaveCSS("left", "-99999px");
  }
}

test("[r10] 编辑态收尾→点其他页签：覆盖层必须屏外", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "tabresidue-a");

  // 基线：宿主存在且不在屏外，视频块可见。
  const host = page.locator("[data-media-pane]");
  await expect(host).toHaveCount(1);
  await expect(host).not.toHaveCSS("left", "-99999px");
  await expect(
    page.locator('.cm-media-widget[data-media-kind="video"]'),
  ).toBeVisible();

  // 模式切换 ×3 轮（每轮 preview→edit），模拟真机反复切换节奏。
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("preview");
    });
    await page.locator(".preview-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("edit");
    });
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
  }

  // 打开第二份无视频文档（默认预览模式），再切到编辑模式。
  await openDocB(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  // 文档 B 无视频：任何媒体覆盖层都必须屏外，否则即「视频画面显示在其他页签」。
  await expectAllHostsOffscreen(page);
  await page.screenshot({ path: path.join(OUT, "edit-end.png") });
});

test("[r10] 预览态收尾→点其他页签：覆盖层必须屏外", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "tabresidue-b");

  const host = page.locator("[data-media-pane]");
  await expect(host).toHaveCount(1);
  await expect(host).not.toHaveCSS("left", "-99999px");

  // 模式切换以 preview 收尾（edit→preview→edit→preview）。
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("preview");
    });
    await page.locator(".preview-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("edit");
    });
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
  }
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(150);

  // 文档 B 保持默认预览模式（不再切编辑）。
  await openDocB(page);

  await expectAllHostsOffscreen(page);
  await page.screenshot({ path: path.join(OUT, "preview-end.png") });
});

test("[r10] 切换后快速点页签（burst 窗口内）：覆盖层必须屏外", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "tabresidue-c");

  const host = page.locator("[data-media-pane]");
  await expect(host).toHaveCount(1);
  await expect(host).not.toHaveCSS("left", "-99999px");

  // 模式切换 ×3 轮（每轮 preview→edit）。
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("preview");
    });
    await page.locator(".preview-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("edit");
    });
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
  }

  // 切到文档 B 后仅等 60ms（宿主 burst 重测窗口约 15 帧内）即断言，
  // 模拟真机快速操作下覆盖层尚未收敛的中间态。
  await openDocB(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(60);

  await expectAllHostsOffscreen(page);
  await page.screenshot({ path: path.join(OUT, "fast-click.png") });
});

test("[r10] 点击已存在页签（真实 UI 点击）：覆盖层必须屏外", async ({
  page,
}) => {
  await boot(page);

  // 先开文档 B（无视频），使其成为「已存在页签」。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/r10tab/doc-b-pre.md",
      "预先打开的第二份文档\n",
      "doc-b-pre.md",
    );
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });

  // 再开文档 A（含视频）并切编辑态。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/r10tab/tabresidue-d.md",
      "![clip](<assets/clip.mp4>)\n\n正文\n",
      "tabresidue-d.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  // 基线：宿主存在且不在屏外。
  const host = page.locator("[data-media-pane]");
  await expect(host).toHaveCount(1);
  await expect(host).not.toHaveCSS("left", "-99999px");

  // 模式切换 ×3 轮（每轮 preview→edit），复用既有循环写法。
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("preview");
    });
    await page.locator(".preview-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("edit");
    });
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
  }

  // 真实点击已存在的页签 B（走 UI 点击，而非 openFile 激活）。
  await page
    .locator("[data-testid='tab-title']", { hasText: "doc-b-pre.md" })
    .click();
  // 等页签 B 处于激活态（其预览内容仍在）。
  await page.waitForTimeout(300);
  await expect(
    page.locator("[data-testid='tab-title']", { hasText: "doc-b-pre.md" }),
  ).toBeVisible();
  await expect(page.locator(".preview-content")).toBeVisible();

  // 给自愈路径留时间：300ms 后仍显示即持久残留。
  await page.waitForTimeout(300);

  // 断言前先截图存证（红了也有图）。
  await page.screenshot({ path: path.join(OUT, "ui-click.png") });
  await expectAllHostsOffscreen(page);

  // 800ms 后再断言，区分「瞬时未收敛」与「持久残留」。
  await page.waitForTimeout(800);
  await page.screenshot({ path: path.join(OUT, "ui-click-late.png") });
  await expectAllHostsOffscreen(page);
});

/**
 * Test A5：主线程压力注入变体。
 *
 * 复现率提升探针：busy-wait rAF 循环（~30ms/帧）模拟真机 WKWebView 主线程
 * 争用，放大模式切换 / 页签切换的时序乱序。
 *
 * 口径说明：红=复现真机残留（覆盖层未屏外），绿=headless 压力不足未复现。
 */
test("[r10] 压力页签切换：busy-wait 下点其他页签视频不得残留（复现探针）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "tabresidue-stall");

  // 安装 busy-wait 压力循环（固定 30ms，保持确定性）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__r10Stall = true;
    const stall = () => {
      if (!w.__r10Stall) return;
      // busy-wait ~30ms：把 rAF 后半段的工作挤进下一帧，制造滚动帧内乱序
      const start = performance.now();
      while (performance.now() - start < 30) {
        /* spin */
      }
      requestAnimationFrame(stall);
    };
    requestAnimationFrame(stall);
  });

  // 模式切换 ×3 轮（preview→edit），复用 A1 循环写法。
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("preview");
    });
    await page.locator(".preview-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_store__.getState().setEditorMode("edit");
    });
    await page.locator(".cm-content").waitFor({ timeout: 10000 });
    await page.waitForTimeout(150);
  }

  // 切到无视频文档 B，再切编辑模式。
  await openDocB(page);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(300);

  // 断言前截图存证（红了也有图）。
  await page.screenshot({ path: path.join(OUT, "stall-click.png") });

  // 停压力循环后再断言，避免断言本身被 stall 拖慢。
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__r10Stall = false;
  });
  await expectAllHostsOffscreen(page);
});
