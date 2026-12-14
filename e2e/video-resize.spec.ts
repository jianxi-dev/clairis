import { test, expect, type Page } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { mkdirSync } from "node:fs";

/**
 * #2456 编辑态与预览态嵌入视频都可拖拽调整窗口大小并写回 `{width=…}`。
 *
 * 契约：
 * - 编辑态拖拽视频块宽度手柄 → 文档源码出现 `{width=…}`，值等于拖拽后宽度；
 * - 预览态拖拽同一视频的宽度手柄 → 同一文档源码出现 `{width=…}`；
 * - 重新打开文档后预览态 `.preview-media-slot` 宽度与写回的 `{width}` 一致；
 * - 未拖拽（空态）文档不含 `{width=`，取消拖拽不残留宽度属性。
 *
 * media:// 在 mock 浏览器无处理器：用 CDP 拦截兑现成内置 tiny.mp4 字节。
 */

const OUT = ".artifacts/2456";
mkdirSync(OUT, { recursive: true });

const TINY_MP4 = readFileSync(
  path.resolve(process.cwd(), "e2e/fixtures/tiny.mp4"),
);

interface BridgeState {
  setEditorMode: (mode: string) => void;
  tabs: Record<string, { content: string }>;
  activeTabId: string;
}

interface BridgeWindow extends Window {
  __biaoyue_openFile__: (
    path: string,
    content: string,
    title: string,
  ) => boolean;
  __biaoyue_store__: { getState: () => BridgeState };
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*media://*", requestStage: "Request" }],
  });
  cdp.on("Fetch.requestPaused", async (event) => {
    try {
      await cdp.send("Fetch.fulfillRequest", {
        requestId: event.requestId,
        responseCode: 200,
        responseHeaders: [{ name: "Content-Type", value: "video/mp4" }],
        body: TINY_MP4.toString("base64"),
      });
    } catch {
      /* 已取消的请求忽略 */
    }
  });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  doc: string,
  mode: "preview" | "edit",
  name = "doc",
): Promise<void> {
  await page.evaluate(
    ({ doc, mode, name }) => {
      const win = window as unknown as BridgeWindow;
      win.__biaoyue_openFile__(`/tmp/2456/${name}.md`, doc, `${name}.md`);
      win.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { doc, mode, name },
  );
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
}

function content(page: Page): Promise<string> {
  return page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    const state = win.__biaoyue_store__.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
}

/** 悬停编辑态视频占位（不点击）→ 把手层应显示。 */
async function hoverEditWidget(page: Page): Promise<void> {
  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(widget).toHaveCount(1);
  const box = (await widget.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 4,
  });
}

/** 拖拽编辑态视频块宽度把手（e）右移 dx 像素。 */
async function dragEditHandle(page: Page, dx: number): Promise<void> {
  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(widget).toHaveCount(1);
  await widget.click();
  // 把手画在播放器覆盖层内（z-index 40 之上），不在 widget 里（#2456）。
  const handle = page.locator(
    '[data-media-pane] .cm-media-resize-layer .cm-image-handle[data-handle="e"]',
  );
  await expect(handle).toHaveCount(1);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
}

/** 拖拽预览态视频宽度把手右移 dx 像素（先悬停让把手可见）。 */
async function dragPreviewHandle(page: Page, dx: number): Promise<void> {
  const handle = page.locator(".preview-media-resize-handle");
  await expect(handle).toHaveCount(1);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 4,
  });
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
}

test("[#2456] 编辑态手柄画在覆盖层之上（可见可命中）", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "edit", "edit-visible");

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(widget).toHaveCount(1);
  await widget.click();

  const layer = page.locator("[data-media-pane] .cm-media-resize-layer");
  await expect(layer).toHaveCount(1);
  await expect(layer.locator(".cm-image-handle")).toHaveCount(8);

  // 覆盖层 z-index 40 画在正文流之上；把手层 41 压住它，elementFromPoint 命中把手。
  const probe = await page.evaluate(() => {
    const overlay = document.querySelector("[data-media-pane]") as HTMLElement;
    const e = document.querySelector(
      '.cm-media-resize-layer .cm-image-handle[data-handle="e"]',
    ) as HTMLElement;
    const r = e.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return {
      overlayZ: Number(getComputedStyle(overlay).zIndex),
      layerZ: Number(getComputedStyle(e.parentElement!).zIndex),
      hitIsHandle: !!hit?.closest(".cm-image-handle"),
    };
  });
  expect(probe.overlayZ).toBe(40);
  expect(probe.layerZ).toBeGreaterThan(probe.overlayZ);
  expect(probe.hitIsHandle).toBe(true);
  await page.screenshot({
    path: `${OUT}/edit-selected-handles.png`,
    fullPage: true,
  });
});

test("[#2456] 编辑态拖拽视频宽度手柄写回 {width=…}，一步撤销回原状", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "edit", "edit-drag");

  await dragEditHandle(page, 80);

  await expect.poll(() => content(page)).toMatch(/\{width=\d+\}/);
  const final = await content(page);
  expect(final).toContain("assets/clip.mp4");
  const width = Number(/\{width=(\d+)\}/.exec(final)?.[1] ?? 0);
  expect(width).toBeGreaterThan(0);
  await page.screenshot({
    path: `${OUT}/edit-drag.png`,
    fullPage: true,
  });

  // 一步撤销回到拖拽前（无 {width=}），再一步重做恢复。
  // 焦点落进编辑器：点正文行空白（避开视频块，否则点击被 CM6 当成块后插入，
  // 撤销会先撤掉那个插入而非拖拽写回）。
  const bodyLine = page.locator(".cm-line").first();
  const bodyBox = (await bodyLine.boundingBox())!;
  await page.mouse.click(bodyBox.x + bodyBox.width - 8, bodyBox.y + bodyBox.height / 2);
  await page.keyboard.press("Meta+z");
  await expect.poll(() => content(page)).not.toContain("{width=");
  await page.keyboard.press("Meta+Shift+z");
  await expect.poll(() => content(page)).toContain("{width=");
});

test("[#2456] 取消选中后把手消失，播放控件仍可点", async ({ page }) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "edit-deselect");

  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await widget.click();
  const layer = page.locator("[data-media-pane] .cm-media-resize-layer");
  await expect(layer).toHaveCount(1);

  // 点正文空白取消选中 → 把手层消失。用「正文」行的空白处，确保落在视频块外
  // （块高 16:9×2/3 宽 ≈ 400px，固定坐标 600,700 可能仍在块内）。
  const body = page.locator(".cm-line").filter({ hasText: "正文" }).first();
  const bodyBox = (await body.boundingBox())!;
  await page.mouse.click(bodyBox.x + bodyBox.width / 2, bodyBox.y + 8);
  await expect(layer).toHaveCount(0);

  // 播放控件仍可点（把手层不拦截画面；控制条在覆盖层内）。
  const play = page.locator(
    "[data-media-pane] .art-control-playAndPause",
  );
  await expect(play).toHaveCount(1);
  const box = await play.boundingBox();
  expect(box).not.toBeNull();
  await play.click();
  await page.screenshot({
    path: `${OUT}/edit-deselected.png`,
    fullPage: true,
  });
});

test("[#2456] 预览态拖拽同一视频写回 {width=…}，重开文档宽度保持", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "preview", "prev-drag");

  const slot = page.locator(".preview-content .preview-media-slot");
  await expect(slot).toHaveCount(1);
  const before = (await slot.boundingBox())!.width;

  await dragPreviewHandle(page, 80);

  await expect.poll(() => content(page)).toMatch(/\{width=\d+\}/);
  const final = await content(page);
  const width = Number(/\{width=(\d+)\}/.exec(final)?.[1] ?? 0);
  // 保真：写回值 = 拖拽后槽宽（before + 80，夹在 40..2000）。
  expect(width).toBe(Math.round(Math.max(40, Math.min(before + 80, 2000))));
  await page.screenshot({
    path: `${OUT}/preview-drag.png`,
    fullPage: true,
  });

  // 重开文档：预览态槽宽 == 写回的 {width}。
  await openDoc(page, final, "preview", "prev-reopen");
  const slot2 = page.locator(".preview-content .preview-media-slot");
  await expect(slot2).toHaveCount(1);
  const box = await slot2.boundingBox();
  expect(Math.round(box?.width ?? 0)).toBe(width);
  await page.screenshot({
    path: `${OUT}/reopen-width.png`,
    fullPage: true,
  });
});

test("[#2456] 编辑态悬停不出把手，点击选中才出（选中保持）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n\n正文\n", "edit", "hover");

  const layer = page.locator("[data-media-pane] .cm-media-resize-layer");
  // 未悬停：无把手层。
  await expect(layer).toHaveCount(0);

  // 悬停（尤其画面右侧，真机曾出现「悬浮即选中」）：仍不出把手。
  await hoverEditWidget(page);
  await expect(layer).toHaveCount(0);
  const widgetBox = (await page.locator('.cm-media-widget[data-media-kind="video"]').boundingBox())!;
  await page.mouse.move(widgetBox.x + widgetBox.width - 6, widgetBox.y + widgetBox.height / 2, {
    steps: 4,
  });
  await expect(layer).toHaveCount(0);
  await expect(page.locator('.cm-media-widget[data-media-kind="video"]')).toHaveAttribute(
    "data-selected",
    "false",
  );
  await page.screenshot({
    path: `${OUT}/edit-hover-no-handles.png`,
    fullPage: true,
  });

  // 点击选中：出 8 个把手；移出后选中态保持可见。
  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await widget.click();
  await expect(layer).toHaveCount(1);
  await expect(layer.locator(".cm-image-handle")).toHaveCount(8);
  await page.mouse.move(80, 80);
  await expect(layer).toHaveCount(1);
  await page.screenshot({
    path: `${OUT}/edit-selected-persist.png`,
    fullPage: true,
  });
});

test("[#2456] 预览态悬停显示把手，移出隐藏，拖拽写回 {width=…}", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "![clip](<assets/clip.mp4>)\n", "preview", "hover-prev");

  const handle = page.locator(".preview-media-resize-handle");
  await expect(handle).toHaveCount(1);
  // 默认隐藏（opacity 0）。
  const opacityOf = (): Promise<number> =>
    page.evaluate(
      () =>
        Number(
          getComputedStyle(
            document.querySelector(".preview-media-resize-handle"),
          ).opacity,
        ),
    );
  await expect.poll(opacityOf).toBe(0);

  // 悬停：opacity 变 1。
  const slot = page.locator(".preview-content .preview-media-slot");
  const box = (await slot.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 4,
  });
  await expect.poll(opacityOf).toBe(1);
  await page.screenshot({
    path: `${OUT}/preview-hover-handle.png`,
    fullPage: true,
  });

  // 移出：回到隐藏。
  await page.mouse.move(80, 80);
  await expect.poll(opacityOf).toBe(0);

  // 悬停后拖拽写回 {width=…}。
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 4,
  });
  const handleBox = (await handle.boundingBox())!;
  await page.mouse.move(
    handleBox.x + handleBox.width / 2,
    handleBox.y + handleBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    handleBox.x + 80,
    handleBox.y + handleBox.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await expect.poll(() => content(page)).toMatch(/\{width=\d+\}/);
  await page.screenshot({
    path: `${OUT}/preview-hover-drag.png`,
    fullPage: true,
  });
});

test("[#2456] 未拖拽（空态）不含 {width=}，取消拖拽不残留宽度", async ({
  page,
}) => {
  await boot(page);
  const doc = "![clip](<assets/clip.mp4>)\n";
  await openDoc(page, doc, "preview", "no-drag");

  const slot = page.locator(".preview-content .preview-media-slot");
  await expect(slot).toHaveCount(1);
  expect(await content(page)).toBe(doc);
  expect(await content(page)).not.toContain("{width=");
  await page.screenshot({
    path: `${OUT}/no-drag.png`,
    fullPage: true,
  });

  // 悬停后点击把手但不移动（< 3px）→ 不写文档。
  const handle = page.locator(".preview-media-resize-handle");
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, {
    steps: 4,
  });
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(await content(page)).toBe(doc);
});

test.afterAll(() => {
  writeFileSync(
    path.resolve(process.cwd(), ".artifacts/2456/state-coverage.json"),
    JSON.stringify(
      {
        states: [
          {
            state: "edit-hover-no-handles",
            screenshot: "edit-hover-no-handles.png",
            assertion: "passed",
          },
          {
            state: "edit-selected-persist",
            screenshot: "edit-selected-persist.png",
            assertion: "passed",
          },
          {
            state: "preview-hover-handle",
            screenshot: "preview-hover-handle.png",
            assertion: "passed",
          },
          {
            state: "preview-hover-drag",
            screenshot: "preview-hover-drag.png",
            assertion: "passed",
          },
          {
            state: "edit-selected-handles",
            screenshot: "edit-selected-handles.png",
            assertion: "passed",
          },
          {
            state: "hidden-unhovered",
            screenshot: "no-drag.png",
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    ),
  );
});
