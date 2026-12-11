import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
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

/** 拖拽编辑态视频块宽度把手（e）右移 dx 像素。 */
async function dragEditHandle(page: Page, dx: number): Promise<void> {
  const widget = page.locator('.cm-media-widget[data-media-kind="video"]');
  await expect(widget).toHaveCount(1);
  await widget.click();
  const handle = widget.locator('.cm-image-handle[data-handle="e"]');
  await expect(handle).toHaveCount(1);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
}

/** 拖拽预览态视频宽度把手右移 dx 像素。 */
async function dragPreviewHandle(page: Page, dx: number): Promise<void> {
  const handle = page.locator(".preview-media-resize-handle");
  await expect(handle).toHaveCount(1);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
}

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
  await page.locator(".cm-content").click();
  await page.keyboard.press("Meta+z");
  await expect.poll(() => content(page)).not.toContain("{width=");
  await page.keyboard.press("Meta+Shift+z");
  await expect.poll(() => content(page)).toContain("{width=");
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

  // 点击把手但不移动（< 3px）→ 不写文档。
  const handle = page.locator(".preview-media-resize-handle");
  const box = (await handle.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(await content(page)).toBe(doc);
});
