import { test, expect, type Page } from "@playwright/test";

/**
 * 分屏捏合缩放隔离（excalidraw-editor-2 1.8 / D8）。
 *
 * 断言（功能语言）：
 * - 左右窗格各开一个 excalidraw，在左格捏合缩放：左格缩放条变化、右格保持 100%；
 * - 在右格捏合缩放：右格变化、左格保持；
 * - 左格滚轮（Ctrl+滚轮）缩放：右格不变；
 * - ⌘+/- 只缩放聚焦窗格，另一格不变；
 * - 缩放记忆按页签独立（切回不串）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function openFile(page: Page, filePath: string) {
  await page.evaluate((p) => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (
          path: string,
          content: string,
          title: string,
        ) => void;
      }
    ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
  }, filePath);
  await page.waitForTimeout(300);
}

function zoomOf(page: Page, paneId: string) {
  return page
    .locator(`[data-pane-id="${paneId}"] [data-testid="viewer-zoom-value"]`)
    .first();
}

async function paneIds(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("[data-pane-id]")).map(
      (el) => el.getAttribute("data-pane-id") ?? "",
    ),
  );
}

/** 在指定窗格的查看器容器上派发 WebKit 捏合手势（gesturestart + gesturechange）。 */
async function pinch(
  page: Page,
  paneId: string,
  scale: number,
): Promise<void> {
  await page.evaluate(
    ([pid, s]) => {
      const pane = document.querySelector(`[data-pane-id="${pid}"]`);
      const stage = pane?.querySelector<HTMLElement>(
        '[data-testid="excalidraw-readonly-stage"]',
      );
      const target = stage ?? pane ?? document.body;
      target.dispatchEvent(
        new Event("gesturestart", { bubbles: true, cancelable: true }),
      );
      target.dispatchEvent(
        Object.assign(new Event("gesturechange", { bubbles: true, cancelable: true }), {
          scale: s,
        }),
      );
    },
    [paneId, scale] as const,
  );
  await page.waitForTimeout(120);
}

test("分屏捏合缩放隔离：左格捏合只改左格，右格保持 100%（反之亦然）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/left.excalidraw");
  await expect(page.getByTestId("excalidraw-readonly-stage")).toHaveCount(1);

  // 右分新格，把第二个 excalidraw 开进新格（splitPane 建空格并聚焦）。
  await page.evaluate(() => {
    window.__biaoyue_store__.getState().splitPane("row");
  });
  await page.waitForTimeout(200);
  await openFile(page, "/Users/test/right.excalidraw");

  const ids = await paneIds(page);
  expect(ids.length).toBe(2);
  const [leftPane, rightPane] = ids;

  await expect(zoomOf(page, leftPane)).toHaveText("100%");
  await expect(zoomOf(page, rightPane)).toHaveText("100%");

  // 左格捏合放大：只有左格变。
  await pinch(page, leftPane, 1.5);
  await expect(zoomOf(page, leftPane)).not.toHaveText("100%");
  await expect(zoomOf(page, rightPane)).toHaveText("100%");

  // 右格捏合放大：右格变，左格保持上一值。
  const leftAfterPinch = await zoomOf(page, leftPane).textContent();
  await pinch(page, rightPane, 1.5);
  await expect(zoomOf(page, rightPane)).not.toHaveText("100%");
  expect(await zoomOf(page, leftPane).textContent()).toBe(leftAfterPinch);
});

test("分屏滚轮缩放隔离：左格 Ctrl+滚轮只改左格，右格不变", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/left.excalidraw");
  await page.evaluate(() => {
    window.__biaoyue_store__.getState().splitPane("row");
  });
  await page.waitForTimeout(200);
  await openFile(page, "/Users/test/right.excalidraw");

  const ids = await paneIds(page);
  const [leftPane, rightPane] = ids;

  const leftStage = page.locator(
    `[data-pane-id="${leftPane}"] [data-testid="excalidraw-readonly-stage"]`,
  );
  const box = (await leftStage.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -240);
  await page.keyboard.up("Control");
  await page.waitForTimeout(150);

  await expect(zoomOf(page, leftPane)).not.toHaveText("100%");
  await expect(zoomOf(page, rightPane)).toHaveText("100%");
});

test("分屏 ⌘+/- 只缩放聚焦窗格，另一格不变", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/left.excalidraw");
  await page.evaluate(() => {
    window.__biaoyue_store__.getState().splitPane("row");
  });
  await page.waitForTimeout(200);
  await openFile(page, "/Users/test/right.excalidraw");

  const ids = await paneIds(page);
  const [leftPane, rightPane] = ids;

  // 聚焦左格后按 ⌘+：只有左格变。
  await page.evaluate((pid) => {
    window.__biaoyue_store__.getState().focusPane(pid);
  }, leftPane);
  await page.waitForTimeout(100);
  await page.keyboard.press("Meta+=");
  await page.waitForTimeout(150);
  await expect(zoomOf(page, leftPane)).toHaveText("110%");
  await expect(zoomOf(page, rightPane)).toHaveText("100%");

  // 聚焦右格后按 ⌘+：只有右格变，左格保持 110%。
  await page.evaluate((pid) => {
    window.__biaoyue_store__.getState().focusPane(pid);
  }, rightPane);
  await page.waitForTimeout(100);
  await page.keyboard.press("Meta+=");
  await page.waitForTimeout(150);
  await expect(zoomOf(page, rightPane)).toHaveText("110%");
  await expect(zoomOf(page, leftPane)).toHaveText("110%");
});

test("缩放记忆按页签独立：左格缩放后切到右格页签不串", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/left.excalidraw");
  await page.evaluate(() => {
    window.__biaoyue_store__.getState().splitPane("row");
  });
  await page.waitForTimeout(200);
  await openFile(page, "/Users/test/right.excalidraw");

  const ids = await paneIds(page);
  const [leftPane, rightPane] = ids;

  await pinch(page, leftPane, 1.5);
  const leftZoom = await zoomOf(page, leftPane).textContent();
  expect(leftZoom).not.toBe("100%");
  await expect(zoomOf(page, rightPane)).toHaveText("100%");

  // 在右格捏合：右格变，左格保持。
  await pinch(page, rightPane, 1.5);
  const rightZoom = await zoomOf(page, rightPane).textContent();
  expect(rightZoom).not.toBe("100%");
  expect(await zoomOf(page, leftPane).textContent()).toBe(leftZoom);
});
