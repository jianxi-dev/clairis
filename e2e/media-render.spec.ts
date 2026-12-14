import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
).toString("base64");
const TINY_MP4_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}/e2e/fixtures/tiny.mp4`;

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
  }, TINY_MP4);
}

/**
 * 媒体引用渲染（#103 的后半段）：插进去只是第一步，还得看得见。
 *
 * `![x](assets/pic.png)` 是相对文档的，导航器按页面 base 解析会 404；
 * 必须落到文档目录再换成 asset:// / media://。这里断言的正是「换过之后
 * 的 src」，而不是「有一个 img 元素」——后者在 404 时同样成立。
 */

async function openPreview(
  page: import("@playwright/test").Page,
  doc: string,
  name: string,
) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    ({ doc, name }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(`/tmp/${name}/${name}.md`, doc, `${name}.md`);
      win.__biaoyue_store__.getState().setEditorMode("preview");
    },
    { doc, name },
  );
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
}

async function openEditor(
  page: import("@playwright/test").Page,
  doc: string,
  name: string,
) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    ({ doc, name }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(`/tmp/${name}/${name}.md`, doc, `${name}.md`);
      win.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { doc, name },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

test("相对图片解析成 asset:// 再进 img.src", async ({ page }) => {
  await openPreview(page, "![pic](assets/pic.png)\n", "mimg");
  const img = page.locator(".preview-content img").first();
  await expect(img).toHaveCount(1);
  const src = await img.getAttribute("src");
  expect(src).toContain("asset://");
  expect(src).toContain("assets");
  expect(src).not.toBe("assets/pic.png");
});

test("相对视频渲染成播放器，src 走 media://", async ({ page }) => {
  await openPreview(page, "![clip](assets/clip.mp4)\n", "mvid");
  // #1863：预览态内嵌视频统一挂 VideoPlayer（ArtPlayer），占位保留原始 media:// src
  const slot = page.locator(".preview-content [data-media-src]").first();
  await expect(slot).toHaveCount(1);
  const src = await slot.getAttribute("data-media-src");
  expect(src?.startsWith("media://")).toBe(true);
  // 不是裂图：markdown 的 ![] 对视频要出播放器，不能落在 img 里
  await expect(page.locator(".preview-content img")).toHaveCount(0);
});

test("远程图片保持原样，不被本地化", async ({ page }) => {
  await openPreview(page, "![r](https://example.com/a.png)\n", "mremote");
  await expect(page.locator(".preview-content img").first()).toHaveAttribute(
    "src",
    "https://example.com/a.png",
  );
});

test("拖动写入的宽度注释：预览尊重同一宽度，且不露注释文本", async ({
  page,
}) => {
  await openPreview(page, "![pic](assets/pic.png)<!--w=320-->\n", "mwidth");
  const img = page.locator(".preview-content img").first();
  await expect(img).toHaveCount(1);
  await expect(img).toHaveAttribute("width", "320");
  // 注释是持久化用的，不该变成一行可见文字
  const text = await page.locator(".preview-content").innerText();
  expect(text).not.toContain("w=320");
  expect(text).not.toContain("<!--");
});

test("编辑态：图片显示出来，宽度注释不露成文本", async ({ page }) => {
  await openEditor(page, "![pic](assets/pic.png)<!--w=320-->\n", "medit");
  await page.locator(".cm-content").click();
  await expect(page.locator('.cm-content img[src^="asset://"]')).toHaveCount(1);
  const text = await page.locator(".cm-content").innerText();
  expect(text).not.toContain("w=320");
  expect(text).not.toContain("<!--");
});

test("属性块宽度/高度落到 img 上，属性文本不露出来", async ({ page }) => {
  await openPreview(
    page,
    "![pic](assets/pic.png){width=420 height=200 align=left}\n",
    "mattr",
  );
  const img = page.locator(".preview-content img").first();
  await expect(img).toHaveCount(1);
  await expect(img).toHaveAttribute("width", "420");
  await expect(img).toHaveAttribute("height", "200");
  const box = await img.boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(420);
  expect(Math.round(box?.height ?? 0)).toBe(200);
  const figureBox = await page
    .locator(".preview-content figure")
    .first()
    .boundingBox();
  expect(Math.abs((box?.x ?? 0) - (figureBox?.x ?? 0))).toBeLessThanOrEqual(2);
  const text = await page.locator(".preview-content").innerText();
  expect(text).not.toContain("width=420");
  expect(text).not.toContain("height=200");
  expect(text).not.toContain("align=left");
});

test("旧宽度注释与属性块共存：属性块优先，注释不露文本", async ({ page }) => {
  await openPreview(
    page,
    "![pic](assets/pic.png){width=420}<!--w=320-->\n",
    "mmixed",
  );
  const img = page.locator(".preview-content img").first();
  await expect(img).toHaveCount(1);
  await expect(img).toHaveAttribute("width", "420");
  const text = await page.locator(".preview-content").innerText();
  expect(text).not.toContain("w=320");
  expect(text).not.toContain("width=420");
  expect(text).not.toContain("<!--");
});

test("编辑态：属性块不露成文本，图片正常显示", async ({ page }) => {
  await openEditor(page, "![pic](assets/pic.png){width=420}\n", "meditattr");
  await page.locator(".cm-content").click();
  await expect(page.locator('.cm-content img[src^="asset://"]')).toHaveCount(1);
  const text = await page.locator(".cm-content").innerText();
  expect(text).not.toContain("width=420");
  expect(text).not.toContain("{");
});

test("文件名带空格：视频仍渲染成播放器，不退化成正文", async ({ page }) => {
  const name = "克里斯 - 每天悬挂100秒丨小改变 大收获 - 001.mp4";
  await openPreview(page, `![${name}](<assets/${name}>)\n`, "mspace");
  await expect(page.locator(".preview-content [data-media-src]")).toHaveCount(
    1,
  );
  const src = await page
    .locator(".preview-content [data-media-src]")
    .getAttribute("data-media-src");
  expect(src?.startsWith("media://")).toBe(true);
  expect(src).toContain("%20");
  // 退化的典型症状：整段 markdown 源码变成正文
  const text = await page.locator(".preview-content").innerText();
  expect(text).not.toContain("![");
});

test("MD 嵌入视频渲染成 VideoPlayer 并可播放", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await installRealVideo(page);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(
      "/tmp/mdv/video.md",
      "![clip](assets/clip.mp4)\n",
      "video.md",
    );
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
  // #1863：内嵌视频统一挂 VideoPlayer（embedded=true）
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await expect(player).toBeVisible({ timeout: 10000 });
  await expect(
    page.locator("[data-media-pane] .art-control[data-name='playlist']"),
  ).toHaveCount(1);
  // 占位保留原始 media:// src（#1863 注册源）
  const slot = page.locator(".preview-content [data-media-src]").first();
  await expect(slot).toHaveAttribute("data-media-src", /media:\/\//);
  const video = player.locator("video");
  await expect(video).toHaveCount(1);

  await video.evaluate((el: HTMLVideoElement, url: string) => {
    el.src = url;
  }, TINY_MP4_URL);
  await video.evaluate((el: HTMLVideoElement) => el.play());
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime), {
      timeout: 10000,
    })
    .toBeGreaterThan(0);
});

test("HTML 预览 iframe 内视频渲染成带 controls 的 video", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await installRealVideo(page);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const doc =
      '<video controls preload="metadata" src="assets/clip.mp4"></video>';
    win.__biaoyue_openFile__("/tmp/htv/video.html", doc, "video.html");
    win.__biaoyue_store__.getState().setEditorMode("preview");
    // mock 环境 isTauriEnv 为真，标记 dirty 才会回退 srcdoc 加载重写后的视频。
    win.__biaoyue_store__.getState().updateContent(doc);
  });
  const frame = page.locator('iframe[title="HTML 预览"]');
  await frame.waitFor({ timeout: 10000 });
  const contentFrame = await frame
    .elementHandle()
    .then((h) => h?.contentFrame());
  expect(contentFrame).not.toBeNull();
  const video = contentFrame!.locator("video");
  await expect(video).toHaveCount(1);
  await expect(video).toHaveJSProperty("controls", true);
  const src = await video.getAttribute("src");
  expect(src).toBeTruthy();
  expect(src).not.toBe("assets/clip.mp4");

  await video.evaluate((el: HTMLVideoElement, url: string) => {
    el.src = url;
  }, TINY_MP4_URL);
  await video.evaluate((el: HTMLVideoElement) => el.play());
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime), {
      timeout: 10000,
    })
    .toBeGreaterThan(0);
});

test("视频播放器音量/进度滑块 thumb 可见且与轨道有对比", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await installRealVideo(page);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/movies/ep1.mp4", "", "ep1.mp4");
  });
  const player = page.locator(".art-video-player").first();
  await player.waitFor({ timeout: 10000 });

  await page.locator(".art-control-volume").first().hover();
  const volumeThumb = page.locator(".art-volume-indicator").first();
  const volumeBox = await volumeThumb.boundingBox();
  expect(volumeBox?.width ?? 0).toBeGreaterThan(0);
  const colors = await page.evaluate(() => {
    const thumb = document.querySelector(
      ".art-volume-indicator",
    ) as HTMLElement;
    const track = document.querySelector(".art-volume-handle") as HTMLElement;
    return {
      thumb: getComputedStyle(thumb).backgroundColor,
      track: getComputedStyle(track).backgroundColor,
    };
  });
  expect(colors.thumb).not.toBe(colors.track);

  const progressBox = await page
    .locator(".art-progress-indicator")
    .first()
    .boundingBox();
  expect(progressBox?.width ?? 0).toBeGreaterThan(0);

  const video = page.locator(".art-video-player video").first();
  // C-6 起视频按暂停态打开，不会自行推进；这里显式起播再断言 currentTime。
  await video.evaluate((el: HTMLVideoElement) => el.play());
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime), {
      timeout: 10000,
    })
    .toBeGreaterThan(0);

  const tabId = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const tab = Object.values(
      store.getState().tabs as Record<string, any>,
    ).find((t: any) => t.path === "/tmp/movies/ep1.mp4") as any;
    return tab?.id ?? "";
  });
  expect(tabId).not.toBe("");
  await page.evaluate((id) => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().closeTab(id);
  }, tabId);
  await expect(page.locator(".art-video-player")).toHaveCount(0);
  await expect(page.locator("video")).toHaveCount(0);
});

test("编辑态视频块：2/3 宽居中、可播放、拖把手调宽、块手柄视频图标", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await installRealVideo(page);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(
      "/tmp/vlayout/video.md",
      "![clip](assets/clip.mp4)\n",
      "video.md",
    );
    win.__biaoyue_store__.getState().setEditorMode("edit");
  });

  const container = page.locator(".cm-media-widget").first();
  await expect(container).toHaveCount(1);
  await expect(container).toHaveAttribute("data-media-kind", "video");
  await expect(container).toHaveAttribute("data-align", "center");

  // 容器宽 / 行宽 ≈ 0.667。
  const ratio = await container.evaluate((el) => {
    const line = el.closest(".cm-line") as HTMLElement | null;
    return line
      ? el.getBoundingClientRect().width / line.getBoundingClientRect().width
      : 0;
  });
  expect(Math.abs(ratio - 0.667)).toBeLessThanOrEqual(0.02);

  // #2254：编辑态视频块改挂 ArtPlayer 覆盖层，正文流内无原生 video。
  await expect(page.locator(".cm-content video")).toHaveCount(0);
  const player = page.locator("[data-media-pane] .art-video-player").first();
  await expect(player).toBeVisible({ timeout: 10000 });
  const video = player.locator("video");
  await expect
    .poll(() => video.evaluate((el: HTMLVideoElement) => el.readyState), {
      timeout: 10000,
    })
    .toBeGreaterThanOrEqual(1);

  // 点击容器选中 → 8 个缩放把手。把手画在播放器覆盖层内（z-index 40 之上），
  // 不在 widget 里（#2456：留在 widget 会被画面压住）。
  await container.click();
  const handles = page.locator(
    '[data-media-pane] .cm-media-resize-layer .cm-image-handle',
  );
  await expect(handles).toHaveCount(8);

  // 拖 e 把手改宽。
  const widthBefore = await container.evaluate(
    (el) => el.getBoundingClientRect().width,
  );
  const eHandle = page.locator(
    '[data-media-pane] .cm-media-resize-layer .cm-image-handle[data-handle="e"]',
  );
  const handleBox = await eHandle.boundingBox();
  expect(handleBox).not.toBeNull();
  await page.mouse.move(
    handleBox!.x + handleBox!.width / 2,
    handleBox!.y + handleBox!.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    handleBox!.x + 80,
    handleBox!.y + handleBox!.height / 2,
    {
      steps: 6,
    },
  );
  await page.mouse.up();
  const widthAfter = await container.evaluate(
    (el) => el.getBoundingClientRect().width,
  );
  expect(widthAfter).not.toBe(widthBefore);

  // 取消选中：点行内空白（媒体块居中，右侧留空），把手消失。
  const line = page.locator(".cm-line").first();
  const lineBox = (await line.boundingBox())!;
  await page.mouse.click(
    lineBox.x + lineBox.width - 10,
    lineBox.y + lineBox.height / 2,
  );
  await expect(handles).toHaveCount(0);

  // 块手柄图标为 VideoOutlined + 六点拖拽（A-8.1）。
  const contentBox = await page.evaluate(() => {
    const rect = (
      document.querySelector(".cm-content") as HTMLElement
    ).getBoundingClientRect();
    return { left: rect.left, width: rect.width };
  });
  await page.mouse.move(
    Math.max(lineBox.x, contentBox.left + contentBox.width * 0.1),
    lineBox.y + lineBox.height / 2,
  );
  const handle = page.locator('.cm-block-handle[data-block-from="0"]');
  await expect(handle).toHaveClass(/cm-block-handle-visible/, {
    timeout: 3000,
  });
  const icons = await handle.evaluate((el) =>
    Array.from(el.querySelectorAll("svg[data-icon]")).map((svg) =>
      svg.getAttribute("data-icon"),
    ),
  );
  expect(icons).toEqual(["VideoOutlined", "DragHandleOutlined"]);
});

/**
 * #907 B9：嵌入视频默认宽度 SHALL 为内容区宽的 2/3（容差 ±5%），
 * 编辑态与预览态同档。#1863 起预览态占位（`.preview-media-slot`）承载 2/3 宽，
 * 播放器由 MediaPlayerHost 内嵌分支定位到该占位。
 */
test("MD 嵌入视频默认 2/3 内容区宽（预览态与编辑态）", async ({ page }) => {
  await openPreview(page, "![clip](assets/clip.mp4)\n", "mvidwidth");

  const previewRatio = await page.evaluate(() => {
    const fig = document.querySelector(".preview-content figure");
    const slot = document.querySelector(".preview-content .preview-media-slot");
    if (!fig || !slot) return 0;
    return (
      slot.getBoundingClientRect().width / fig.getBoundingClientRect().width
    );
  });
  expect(Math.abs(previewRatio - 0.667)).toBeLessThanOrEqual(0.05);

  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  const editRatio = await page
    .locator('.cm-media-widget[data-media-kind="video"]')
    .first()
    .evaluate((el) => {
      const line = el.closest(".cm-line") as HTMLElement | null;
      return line
        ? el.getBoundingClientRect().width / line.getBoundingClientRect().width
        : 0;
    });
  expect(Math.abs(editRatio - 0.667)).toBeLessThanOrEqual(0.05);
});

/**
 * #906 B8：嵌入图片圆角 SHALL 与视频块一致（同一 token `--media-radius`）。
 *
 * 预览态比 `border-radius`，编辑态图片是 `clip-path`（圆角裁在 img 像素上），
 * 所以比 clip-path 的 round 值与视频 `border-radius`。修复前图片 12px、
 * 视频 6px，两条断言都会失败。
 */
test("图片圆角与视频块一致：预览 border-radius 与编辑 clip-path 都等于视频", async ({
  page,
}) => {
  await openPreview(
    page,
    "![pic](assets/pic.png)\n\n![clip](assets/clip.mp4)\n",
    "mradiuseq",
  );
  await expect(page.locator(".preview-content img").first()).toBeVisible({
    timeout: 5000,
  });
  await expect(
    page.locator(".preview-content .preview-media-slot"),
  ).toHaveCount(1);

  // 预览态：图片四角相同，且等于视频块（#1863 起视频块 = 内嵌占位）。
  const preview = await page.evaluate(() => {
    const img = document.querySelector<HTMLElement>(".preview-content img");
    const slot = document.querySelector<HTMLElement>(
      ".preview-content .preview-media-slot",
    );
    if (!img || !slot) return null;
    const imgStyle = getComputedStyle(img);
    return {
      img: imgStyle.borderRadius,
      imgCorners: [
        imgStyle.borderTopLeftRadius,
        imgStyle.borderTopRightRadius,
        imgStyle.borderBottomLeftRadius,
        imgStyle.borderBottomRightRadius,
      ],
      video: getComputedStyle(slot).borderRadius,
    };
  });
  expect(preview).not.toBeNull();
  expect(preview!.imgCorners.every((c) => c === preview!.img)).toBe(true);
  expect(preview!.img).toBe(preview!.video);

  // 编辑态：图片 clip-path 的 round 值 = 视频 border-radius。
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  const edit = await page.evaluate(() => {
    const img = document.querySelector<HTMLElement>(".cm-image-widget img");
    // #2254：视频块改占位容器（播放器覆盖其上），圆角落在占位上。
    const video = document.querySelector<HTMLElement>(
      '.cm-media-widget[data-media-kind="video"]',
    );
    if (!img || !video) return null;
    const clip = getComputedStyle(img).clipPath;
    const matched = /round\s+([0-9.]+)px/.exec(clip);
    return {
      clip,
      imgRadius: matched ? `${matched[1]}px` : null,
      video: getComputedStyle(video).borderRadius,
    };
  });
  expect(edit).not.toBeNull();
  expect(edit!.imgRadius).not.toBeNull();
  expect(edit!.imgRadius).toBe(edit!.video);
});

/**
 * #903：解析失败必须出**显式占位**，而不是裂图「问号框」。
 *
 * 触发方式：文档路径不带目录分量（`/note.md`）时 `resolveDocMediaHref` 返回 null，
 * 与「未保存文档 / 非 Tauri 环境」是同一条失败分支。这里 mock 掉的是「解析失败」，
 * 不是「协议加载失败」——**真实加载是否正常只能真机验证**（见票内真机清单），
 * 本 spec 的 src 前缀断言同理，只证明「换过协议」，不证明「字节读到了」。
 */
test("解析失败：编辑态出显式占位，不再写原始相对路径", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(
      "/note.md",
      "![pic](assets/pic.png)\n\n![clip](assets/clip.mp4)\n",
      "note.md",
    );
    win.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  const placeholders = page.locator(
    '.cm-media-placeholder[data-testid="media-unresolved"]',
  );
  await expect(placeholders).toHaveCount(2);
  await expect(placeholders.nth(0)).toHaveAttribute("data-media-kind", "image");
  await expect(placeholders.nth(0)).toContainText("[图片: assets/pic.png]");
  await expect(placeholders.nth(1)).toHaveAttribute("data-media-kind", "video");
  await expect(placeholders.nth(1)).toContainText("[视频: assets/clip.mp4]");
  // 回归要点：旧实现在这条分支把原始相对路径写进 src，必然 404。
  await expect(page.locator(".cm-image-widget img")).toHaveCount(0);
  await expect(page.locator(".cm-media-widget video")).toHaveCount(0);
});

test("解析失败：预览态出显式占位，不写裸相对 src（#2378）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__(
      "/note.md",
      "![pic](assets/pic.png)\n\n![clip](assets/clip.mp4)\n",
      "note.md",
    );
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });

  const placeholders = page.locator(".preview-media-unresolved");
  await expect(placeholders).toHaveCount(2);
  await expect(placeholders.nth(0)).toContainText("[图片: assets/pic.png]");
  await expect(placeholders.nth(1)).toContainText("[视频: assets/clip.mp4]");
  // 回归要点：旧实现 `resolved ?? href` 把 null 兜底成裸相对 src，必然 404。
  await expect(page.locator(".preview-content img")).toHaveCount(0);
  await expect(
    page.locator('.preview-content [data-media-src="assets/clip.mp4"]'),
  ).toHaveCount(0);
});

test("无尖括号但含空格的中文 / 破折号文件名：视频仍渲染成播放器并可播", async ({
  page,
}) => {
  const name =
    "【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk - 001 - 【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk.mp4";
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
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    (n) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(
        `/tmp/mspace2/doc.md`,
        `![${n}](assets/${n}){width=863}\n`,
        "doc.md",
      );
      win.__biaoyue_store__.getState().setEditorMode("preview");
    },
    name,
  );
  await page.locator(".preview-content").waitFor({ timeout: 10000 });

  const slot = page.locator(".preview-content [data-media-src]").first();
  await expect(slot).toHaveCount(1);
  const src = await slot.getAttribute("data-media-src");
  expect(src?.startsWith("media://")).toBe(true);
  expect(src).toContain("%20");
  expect(src).toContain("%E3%80%90");
  // 退化的典型症状：整段 markdown 源码变成正文
  await expect(page.locator(".preview-content")).not.toContainText("![");
  // 播放器挂载且可解码（media:// 已被重写为内置 tiny.mp4）
  const video = page.locator("[data-media-pane] .art-video-player video").first();
  await expect(video).toHaveCount(1);
  await expect
    .poll(async () => video.evaluate((el) => (el as HTMLVideoElement).readyState), {
      timeout: 8000,
    })
    .toBeGreaterThanOrEqual(2);
});

test("引用前一段有内联 <u> 标签：路径不被切进标签属性，视频仍可播（#2566 回归）", async ({
  page,
}) => {
  const name =
    "【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk - 001 - 【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk.mp4";
  const doc = `先把这份稿子拆<u style="text-decoration-style:sketch-pencil">成一张分层全</u>景图，<u style="text-decoration-style:filled-dot;text-decoration-color:#f2962c">再给结构化整理。时</u>间菲利

![${name}](assets/${name}){width=863}
`;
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
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    (d) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__("/tmp/mreg/doc.md", d, "doc.md");
      win.__biaoyue_store__.getState().setEditorMode("preview");
    },
    doc,
  );
  await page.locator(".preview-content").waitFor({ timeout: 10000 });

  // 路径没被切进 <u> 属性：不出现 "t<assets" 这种半截标签，也没有残留的 ![
  const html = await page.locator(".preview-content").innerHTML();
  expect(html).not.toContain("t<assets");
  expect(html).not.toContain("![");

  const slot = page.locator(".preview-content [data-media-src]").first();
  await expect(slot).toHaveCount(1);
  const src = await slot.getAttribute("data-media-src");
  expect(src?.startsWith("media://")).toBe(true);

  // 两个 <u> 都保留，且各自带上线型 class（filled-dot 的 style 会被 DOMPurify 丢掉，
  // 线型信息由 class 承载）。
  await expect(
    page.locator('.preview-content u.u-underline-sketch-pencil'),
  ).toHaveCount(1);
  await expect(
    page.locator('.preview-content u.u-underline-filled-dot'),
  ).toHaveCount(1);

  const video = page.locator("[data-media-pane] .art-video-player video").first();
  await expect(video).toHaveCount(1);
  await expect
    .poll(async () => video.evaluate((el) => (el as HTMLVideoElement).readyState), {
      timeout: 8000,
    })
    .toBeGreaterThanOrEqual(2);
});
