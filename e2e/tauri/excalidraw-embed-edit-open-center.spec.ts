import { test, expect, type Page } from "@playwright/test";
import {
  clickEditorMenuItem,
  clickMenuEdit,
} from "../helpers/excalidraw-menu-edit";
import { readFileSync } from "node:fs";

/**
 * 内嵌官方菜单第一项「编辑」打开后内容默认适配居中（excalidraw-editor-5 1.3 / A-3.1；
 * 1.3 入口移入官方菜单）。
 *
 * 断言（功能语言）：
 * - 预览态内嵌白板点内嵌官方菜单第一项「编辑」打开目标文件进入编辑后，内容适配居中：
 *   元素包围盒中心 ≈ 画布中心（偏移 ≤ 画布 5%），全部图形落在画布可视区内
 *   （不停在左上角小图）；
 * - 与直接打开该文件进入编辑的构图一致（同 zoom / 同内容中心）；
 * - 零真实 console error（既有 asset 协议噪声过滤）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

const DOC_PATH = "/Users/test/embed-edit-open-center.md";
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
  return JSON.parse(readFileSync(DAZUKA_PATH, "utf8")) as SceneFile;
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

async function seedBoard(page: Page, disk: string) {
  await page.evaluate(
    ([path, text]) => {
      (
        window as unknown as {
          __biaoyue_excalidraw_disk_map__: Record<string, string>;
        }
      ).__biaoyue_excalidraw_disk_map__ = { [path]: text };
      (
        window as unknown as { __biaoyue_excalidraw_source__?: string }
      ).__biaoyue_excalidraw_source__ = text;
    },
    [BOARD_PATH, disk] as const,
  );
}

async function openDoc(page: Page, mode: "edit" | "preview") {
  await page.evaluate(
    ([p, d]) => {
      (
        window as unknown as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, d);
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

interface EditorAppState {
  scrollX: number;
  scrollY: number;
  zoom: number;
  width: number;
  height: number;
}

/** 读官方编辑器的当前 appState（scrollX / scrollY / zoom / 画布尺寸）。 */
async function readEditorAppState(page: Page): Promise<EditorAppState | null> {
  return page.evaluate(() => {
    const canvas = document.querySelector(
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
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
      const stateNode = fiber.stateNode as Record<string, unknown> | undefined;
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

/** 等编辑画布就绪并稳定（工具条出现 + 官方 appState 可读）。 */
async function waitForEditorReady(page: Page) {
  const canvas = page.locator(
    ".excalidraw-editor-canvas .excalidraw canvas.interactive",
  );
  await expect(canvas).toHaveCount(1);
  await expect(canvas).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
  await expect
    .poll(async () => await readEditorAppState(page), { timeout: 15000 })
    .not.toBeNull();
  await page.waitForTimeout(700);
}

test("预览态点内嵌官方菜单「编辑」打开后内容适配居中，与直接进入编辑一致（A-3.1）", async ({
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

  // 预览态内嵌白板 → 官方菜单第一项「编辑」。
  await openDoc(page, "preview");
  const host = page.locator(".preview-embed-excalidraw");
  await expect(host).toHaveCount(1);
  await expect(
    host.locator("canvas.excalidraw__canvas.interactive").first(),
  ).toBeVisible({ timeout: 15000 });
  await clickMenuEdit(page, host);
  await waitForEditorReady(page);

  const embedState = await readEditorAppState(page);
  expect(embedState).not.toBeNull();

  const measure = (s: EditorAppState) => {
    const left = (bounds.minX + s.scrollX) * s.zoom;
    const right = (bounds.maxX + s.scrollX) * s.zoom;
    const top = (bounds.minY + s.scrollY) * s.zoom;
    const bottom = (bounds.maxY + s.scrollY) * s.zoom;
    return {
      left,
      right,
      top,
      bottom,
      contentCx: (left + right) / 2,
      contentCy: (top + bottom) / 2,
      canvasCx: s.width / 2,
      canvasCy: s.height / 2,
    };
  };

  const embed = measure(embedState!);
  const pad = 8;

  // 全部图形落在画布可视区内（不停左上角小图、不越界）。
  expect(embed.left).toBeGreaterThanOrEqual(-pad);
  expect(embed.right).toBeLessThanOrEqual(embedState!.width + pad);
  expect(embed.top).toBeGreaterThanOrEqual(-pad);
  expect(embed.bottom).toBeLessThanOrEqual(embedState!.height + pad);
  // 内容中心 ≈ 画布中心（偏移 ≤ 画布 5%）。
  expect(Math.abs(embed.contentCx - embed.canvasCx)).toBeLessThanOrEqual(
    embedState!.width * 0.05,
  );
  expect(Math.abs(embed.contentCy - embed.canvasCy)).toBeLessThanOrEqual(
    embedState!.height * 0.05,
  );

  expect(consoleErrors).toEqual([]);
});

test("直接打开该文件进入编辑：内容同样适配居中（A-3.1 同口径基准）", async ({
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
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(disk)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate((p) => {
    (
      window as unknown as {
        __biaoyue_openFile__?: (path: string, content: string) => void;
      }
    ).__biaoyue_openFile__?.(p, "");
  }, BOARD_PATH);
  await page.waitForTimeout(500);
  await clickMenuEdit(page);
  await waitForEditorReady(page);

  const state = await readEditorAppState(page);
  expect(state).not.toBeNull();
  const left = (bounds.minX + state!.scrollX) * state!.zoom;
  const right = (bounds.maxX + state!.scrollX) * state!.zoom;
  const top = (bounds.minY + state!.scrollY) * state!.zoom;
  const bottom = (bounds.maxY + state!.scrollY) * state!.zoom;
  const pad = 8;
  expect(left).toBeGreaterThanOrEqual(-pad);
  expect(right).toBeLessThanOrEqual(state!.width + pad);
  expect(top).toBeGreaterThanOrEqual(-pad);
  expect(bottom).toBeLessThanOrEqual(state!.height + pad);
  expect(
    Math.abs((left + right) / 2 - state!.width / 2),
  ).toBeLessThanOrEqual(state!.width * 0.05);
  expect(
    Math.abs((top + bottom) / 2 - state!.height / 2),
  ).toBeLessThanOrEqual(state!.height * 0.05);

  expect(consoleErrors).toEqual([]);
});
