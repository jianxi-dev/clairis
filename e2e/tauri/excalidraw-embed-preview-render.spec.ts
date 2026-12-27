import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * 预览态内嵌白板正常显示图形（excalidraw-editor-5 1.2 / A-2.1）。
 *
 * 断言（功能语言）：
 * - 预览态内嵌白板的画布可见、有内容（官方画布尺寸 > 0、场景有图形、画面非空白）；
 * - 容器宽度正常（非窄条：≥ 正文区 80% 且 > 400px）；
 * - 无「无法读取白板」回退；
 * - 切换 / 卸载后无残留，无与本功能相关的 console error。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

const DOC_PATH = "/Users/test/embed-preview-render.md";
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

/** 内嵌白板既有的 asset:// 媒体探测噪声（与本功能无关，过滤）。 */
function isKnownNoise(text: string): boolean {
  return text.includes("ERR_UNKNOWN_URL_SCHEME");
}

async function openDoc(page: Page, mode: "edit" | "preview" = "preview") {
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
      ).__biaoyue_openFile__?.(p, d, "embed-preview-render.md");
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

interface EmbedRenderState {
  host: { width: number; height: number };
  canvas: { width: number; height: number };
  canvasElement: { width: number; height: number };
  appState: {
    width: number;
    height: number;
    zoom: number;
    scrollX: number;
    scrollY: number;
  } | null;
  elementCount: number;
  contentBBox: { minX: number; minY: number; maxX: number; maxY: number } | null;
  fallbackText: string | null;
}

/** 读预览态内嵌白板的渲染状态（尺寸 / 官方场景 / 画面内容像素）。 */
async function readEmbedRenderState(page: Page): Promise<EmbedRenderState> {
  return page.evaluate(() => {
    const host = document.querySelector(
      ".preview-embed-excalidraw",
    ) as HTMLElement | null;
    if (!host) {
      return {
        host: { width: 0, height: 0 },
        canvas: { width: 0, height: 0 },
        canvasElement: { width: 0, height: 0 },
        appState: null,
        elementCount: 0,
        contentBBox: null,
        fallbackText: "宿主不存在",
      };
    }
    const canvas = host.querySelector(
      ".preview-embed-excalidraw-canvas",
    ) as HTMLElement | null;
    const canvasEl = host.querySelector(
      "canvas.excalidraw__canvas.interactive",
    ) as HTMLCanvasElement | null;
    const rect = (el: HTMLElement | null) => {
      if (!el) return { width: 0, height: 0 };
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height };
    };

    let appState: EmbedRenderState["appState"] = null;
    let elementCount = 0;
    if (canvasEl) {
      const key = Object.keys(canvasEl).find(
        (k) =>
          k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance"),
      );
      let fiber = (canvasEl as unknown as Record<string, unknown>)[
        key ?? ""
      ] as Record<string, unknown> | undefined;
      for (let i = 0; fiber && i < 80; i += 1) {
        const stateNode = fiber.stateNode as
          | { state?: Record<string, unknown> }
          | undefined;
        const state = stateNode?.state;
        if (
          state &&
          typeof state.width === "number" &&
          state.zoom &&
          typeof state.zoom === "object"
        ) {
          appState = {
            width: state.width as number,
            height: state.height as number,
            zoom: (state.zoom as { value: number }).value,
            scrollX: state.scrollX as number,
            scrollY: state.scrollY as number,
          };
        }
        const node = fiber.stateNode as
          | { scene?: { getElementsIncludingDeleted?: () => unknown[] } }
          | undefined;
        const scene = node?.scene;
        if (scene?.getElementsIncludingDeleted) {
          elementCount = scene.getElementsIncludingDeleted().length;
          break;
        }
        fiber = fiber.return as Record<string, unknown> | undefined;
      }
    }

    let contentBBox: EmbedRenderState["contentBBox"] = null;
    const staticCanvas = host.querySelector(
      "canvas.excalidraw__canvas.static",
    ) as HTMLCanvasElement | null;
    if (staticCanvas && staticCanvas.width > 0 && staticCanvas.height > 0) {
      const ctx = staticCanvas.getContext("2d");
      if (ctx) {
        const { data, width, height } = ctx.getImageData(
          0,
          0,
          staticCanvas.width,
          staticCanvas.height,
        );
        let minX = width;
        let minY = height;
        let maxX = -1;
        let maxY = -1;
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            if (data[i + 3] === 0) continue;
            // 官方预览背景（亮色 #f7f7f6）视为空白底。
            if (
              Math.abs(data[i] - 247) < 3 &&
              Math.abs(data[i + 1] - 247) < 3 &&
              Math.abs(data[i + 2] - 246) < 3
            ) {
              continue;
            }
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
        if (maxX >= 0) contentBBox = { minX, minY, maxX, maxY };
      }
    }

    const fallback = host.querySelector(".cm-embed-fallback");
    return {
      host: rect(host),
      canvas: rect(canvas),
      canvasElement: canvasEl
        ? { width: canvasEl.width, height: canvasEl.height }
        : { width: 0, height: 0 },
      appState,
      elementCount,
      contentBBox,
      fallbackText: fallback?.textContent ?? null,
    };
  });
}

test("预览态内嵌白板：画布可见、有内容、宽度正常、无回退（A-2.1）", async ({
  page,
}) => {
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

  await openDoc(page, "preview");
  const host = page.locator(".preview-embed-excalidraw");
  await expect(host).toHaveCount(1);
  const canvasEl = host.locator("canvas.excalidraw__canvas.interactive");
  await expect(canvasEl).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(700);

  const state = await readEmbedRenderState(page);
  expect(state.fallbackText).toBeNull();

  // 画布可见且尺寸非零（官方画布 + 容器同尺寸）。
  expect(state.canvasElement.width).toBeGreaterThan(0);
  expect(state.canvasElement.height).toBeGreaterThan(0);
  expect(state.canvas.width).toBeGreaterThan(0);
  expect(state.canvas.height).toBeGreaterThan(0);

  // 有内容：场景图形数 > 0，且画面存在非背景像素（不是空白暗色块）。
  expect(state.elementCount).toBeGreaterThan(0);
  expect(state.contentBBox).not.toBeNull();

  // 官方 appState 的画布宽高 > 0（fit-to-width 在预览态生效的前提）。
  expect(state.appState).not.toBeNull();
  expect(state.appState!.width).toBeGreaterThan(0);
  expect(state.appState!.height).toBeGreaterThan(0);

  // 容器宽度正常：非窄条（≥ 正文区 80% 或 > 400px）。
  const proseWidth = await page.evaluate(() => {
    const prose = document.querySelector(
      ".preview-prose",
    ) as HTMLElement | null;
    return prose ? prose.getBoundingClientRect().width : 0;
  });
  expect(state.host.width).toBeGreaterThan(400);
  expect(state.host.width).toBeGreaterThanOrEqual(proseWidth * 0.8);

  // 内容横向铺满可视区：fit-to-width 后图形右缘不越界、左缘不越界。
  const bounds = dazukaBounds(readDazukaScene());
  const { zoom, scrollX, scrollY } = state.appState!;
  const pad = 12;
  const left = (bounds.minX + scrollX) * zoom;
  const right = (bounds.maxX + scrollX) * zoom;
  const top = (bounds.minY + scrollY) * zoom;
  const bottom = (bounds.maxY + scrollY) * zoom;
  expect(left).toBeGreaterThanOrEqual(-pad);
  expect(right).toBeLessThanOrEqual(state.appState!.width + pad);
  expect(top).toBeGreaterThanOrEqual(-pad);
  expect(bottom).toBeLessThanOrEqual(state.appState!.height + pad);

  expect(consoleErrors).toEqual([]);
});

test("预览态内嵌白板：切换编辑态再切回无残留（A-2.1）", async ({ page }) => {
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

  await openDoc(page, "preview");
  await expect(page.locator(".preview-embed-excalidraw")).toHaveCount(1);
  await expect(
    page.locator(".preview-embed-excalidraw canvas.excalidraw__canvas.interactive"),
  ).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(500);

  // 切到编辑态：预览面板整体 display:none（模式切换不 remount），
  // 预览画布不再可见；编辑态内嵌白板接管。
  await openDoc(page, "edit");
  const previewCanvas = page.locator(
    ".preview-embed-excalidraw canvas.excalidraw__canvas.interactive",
  );
  await expect(previewCanvas).toBeHidden({ timeout: 10000 });
  await expect(
    page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]'),
  ).toHaveCount(1);
  await expect(
    page.locator(
      '.cm-embed-widget[data-embed-kind="excalidraw"] canvas.excalidraw__canvas.interactive',
    ),
  ).toBeVisible({ timeout: 15000 });

  // 切回预览态：重新挂载仍正常渲染。
  await openDoc(page, "preview");
  await expect(page.locator(".preview-embed-excalidraw")).toHaveCount(1);
  await expect(
    page.locator(".preview-embed-excalidraw canvas.excalidraw__canvas.interactive"),
  ).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(500);
  const state = await readEmbedRenderState(page);
  expect(state.fallbackText).toBeNull();
  expect(state.canvasElement.height).toBeGreaterThan(0);
  expect(state.elementCount).toBeGreaterThan(0);

  expect(consoleErrors).toEqual([]);
});
