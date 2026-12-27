import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * 编辑态内嵌白板 fit-to-width（excalidraw-editor-5 1.1 / A-1.1、A-1.2）。
 *
 * 断言（功能语言）：
 * - 宽场景（真实 dazuka，41 元素）内嵌编辑态初始所有图形 bounds 在容器内、
 *   右缘不越界、水平居中；
 * - 改变容器宽度后重新按新宽度适配（右缘不越界）；
 * - 手动缩放后调整容器不再强制覆盖（保留 zoom）；
 * - 卸载 / 退出无残留，无与本功能相关的 console error。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

const DOC_PATH = "/Users/test/embed-fit.md";
const BOARD_PATH = "/Users/test/dazuka.excalidraw";

interface SceneElement {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
}

interface SceneFile {
  elements: SceneElement[];
}

function readDazukaScene(): SceneFile {
  const disk = readFileSync(DAZUKA_PATH, "utf8");
  return JSON.parse(disk) as SceneFile;
}

/** dazuka 真实内容包围盒（scene 坐标，与官方 getCommonBounds 同口径）。 */
function dazukaBounds(scene: SceneFile) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of scene.elements) {
    if (el.isDeleted) continue;
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + Math.abs(el.width));
    maxY = Math.max(maxY, el.y + Math.abs(el.height));
  }
  return { minX, minY, maxX, maxY };
}

async function openDoc(page: Page, mode: "edit" | "preview" = "edit") {
  await page.evaluate(
    ([p, d]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, d, "embed-fit.md");
    },
    [DOC_PATH, `![白板](${BOARD_PATH})\n`] as const,
  );
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setEditorMode: (x: string) => void } };
      }
    ).__biaoyue_store__.getState().setEditorMode(m);
  }, mode);
  await page.waitForTimeout(500);
}

/** 读内嵌只读画布的官方 appState（scrollX / scrollY / zoom / width / height）。 */
async function readEmbedAppState(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector(
      ".cm-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
    ) as HTMLCanvasElement | null;
    if (!canvas) return null;
    const key = Object.keys(canvas).find(
      (k) =>
        k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance"),
    );
    if (!key) return null;
    let fiber = (canvas as unknown as Record<string, unknown>)[key] as
      | Record<string, unknown>
      | undefined;
    for (let i = 0; fiber && i < 80; i++) {
      const stateNode = fiber.stateNode as
        | Record<string, unknown>
        | undefined;
      const state = stateNode?.state as Record<string, unknown> | undefined;
      if (state && typeof state.zoom === "object" && "scrollX" in state) {
        return {
          scrollX: state.scrollX as number,
          scrollY: state.scrollY as number,
          zoom: (state.zoom as { value: number }).value,
          width: state.width as number,
          height: state.height as number,
        };
      }
      fiber = fiber.return as Record<string, unknown> | undefined;
    }
    return null;
  });
}

/** 内嵌画布宿主容器尺寸（px）。 */
async function readEmbedContainerRect(page: Page) {
  return page.evaluate(() => {
    const host = document.querySelector(
      ".cm-embed-excalidraw-canvas",
    ) as HTMLElement | null;
    if (!host) return null;
    const rect = host.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
}

/** 内嵌白板既有的 asset:// 媒体探测噪声（与本功能无关，过滤）。 */
function isKnownNoise(text: string): boolean {
  return text.includes("ERR_UNKNOWN_URL_SCHEME");
}

/** 注入真实 dazuka 磁盘（page.evaluate 设对象，与 markdown-board-embed 同口径）。 */
async function seedBoard(page: Page, disk: string) {
  await page.evaluate(
    ([path, text]) => {
      (
        window as unknown as {
          __biaoyue_excalidraw_disk_map__: Record<string, string>;
        }
      ).__biaoyue_excalidraw_disk_map__ = { [path]: text };
    },
    [BOARD_PATH, disk] as const,
  );
}

test("宽场景内嵌编辑态初始 fit-to-width：右缘不越界 + 水平居中（A-1.1）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  const scene = readDazukaScene();
  const bounds = dazukaBounds(scene);
  const disk = readFileSync(DAZUKA_PATH, "utf8");
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page, disk);

  await openDoc(page, "edit");
  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget).toHaveCount(1);
  await expect(widget.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(700);

  const appState = await readEmbedAppState(page);
  expect(appState).not.toBeNull();
  const rect = await readEmbedContainerRect(page);
  expect(rect).not.toBeNull();
  const pad = 8;

  const left = (bounds.minX + appState!.scrollX) * appState!.zoom;
  const right = (bounds.maxX + appState!.scrollX) * appState!.zoom;
  const top = (bounds.minY + appState!.scrollY) * appState!.zoom;
  const bottom = (bounds.maxY + appState!.scrollY) * appState!.zoom;

  // 横向全部图形可见、右边界不越界。
  expect(left).toBeGreaterThanOrEqual(-pad);
  expect(right).toBeLessThanOrEqual(appState!.width + pad);
  // 纵向落入可视区。
  expect(top).toBeGreaterThanOrEqual(-pad);
  expect(bottom).toBeLessThanOrEqual(appState!.height + pad);
  // 水平居中：内容中心 ≈ 容器中心。
  const contentCx = (left + right) / 2;
  expect(Math.abs(contentCx - appState!.width / 2)).toBeLessThanOrEqual(
    appState!.width * 0.05,
  );
  expect(rect!.width).toBeGreaterThan(0);
  expect(consoleErrors).toEqual([]);
});

test("容器宽度变化后重新适配；手动缩放后不强制覆盖（A-1.2）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  const scene = readDazukaScene();
  const bounds = dazukaBounds(scene);
  const disk = readFileSync(DAZUKA_PATH, "utf8");
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page, disk);

  await openDoc(page, "edit");
  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(700);

  // 缩窄容器（模拟窗口分屏 / 布局变化）→ 触发 ResizeObserver 重适配。
  await page.evaluate(() => {
    const frame = document.querySelector(
      '.cm-embed-widget[data-embed-kind="excalidraw"] .cm-embed-frame',
    ) as HTMLElement | null;
    if (frame) frame.style.width = "600px";
  });
  await page.waitForTimeout(700);
  const afterResize = await readEmbedAppState(page);
  expect(afterResize).not.toBeNull();

  const pad = 8;
  const rightAfter = (bounds.maxX + afterResize!.scrollX) * afterResize!.zoom;
  expect(rightAfter).toBeLessThanOrEqual(afterResize!.width + pad);
  const leftAfter = (bounds.minX + afterResize!.scrollX) * afterResize!.zoom;
  expect(leftAfter).toBeGreaterThanOrEqual(-pad);

  // 手动缩放（⌘+'+'）→ zoom 变化，设手动标记。
  const canvas = widget.locator(
    ".cm-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
  );
  await canvas.click({ position: { x: 10, y: 10 } });
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+Equal");
  await page.waitForTimeout(400);
  const afterManual = await readEmbedAppState(page);
  expect(afterManual).not.toBeNull();
  expect(afterManual!.zoom).not.toBe(afterResize!.zoom);
  const manualZoom = afterManual!.zoom;

  // 再次改变容器宽度：手动缩放后不再被强制覆盖（zoom 保留）。
  await page.evaluate(() => {
    const frame = document.querySelector(
      '.cm-embed-widget[data-embed-kind="excalidraw"] .cm-embed-frame',
    ) as HTMLElement | null;
    if (frame) frame.style.width = "900px";
  });
  await page.waitForTimeout(700);
  const afterSecondResize = await readEmbedAppState(page);
  expect(afterSecondResize).not.toBeNull();
  expect(afterSecondResize!.zoom).toBeCloseTo(manualZoom, 6);

  expect(consoleErrors).toEqual([]);
});

test("卸载内嵌白板无残留监听（A-1.2）", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  const disk = readFileSync(DAZUKA_PATH, "utf8");
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page, disk);

  await openDoc(page, "edit");
  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(500);

  // 切到预览态再切回编辑态：内嵌挂载 / 卸载多次，无 console error。
  await openDoc(page, "preview");
  await expect(page.locator(".preview-embed-excalidraw")).toHaveCount(1);
  await page.waitForTimeout(500);
  await openDoc(page, "edit");
  await expect(widget.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(500);

  expect(consoleErrors).toEqual([]);
});
