import { test, expect, type Page } from "@playwright/test";

/**
 * 进入编辑默认居中适配（excalidraw-editor-3 1.2 / A-2.1）。
 *
 * 断言（功能语言）：
 * - 带旧视口（zoom 0.2 + 偏移 scroll）的文档，从预览点「编辑」后，内容按内容
 *   适配并居中于可视区：元素包围盒中心 ≈ 画布中心，且全部内容落在画布内；
 * - 缩放不是文件自带的 0.2；
 * - 进入后手动缩放 / 平移照常，保存写回当前视口（不写旧视口）；
 * - 只读预览行为不变（仍按内容映射，无编辑入口的视口依赖）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

/** 旧视口夹具：zoom 0.2 + 偏移 scroll，元素 bounds 偏离原点（300..900, 200..600）。 */
const STALE_VIEWPORT_SCENE = {
  type: "excalidraw",
  version: 2,
  source: "biaoyue",
  elements: [
    {
      id: "r1",
      type: "rectangle",
      x: 300,
      y: 200,
      width: 600,
      height: 400,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 2,
      strokeStyle: "solid",
      roughness: 1,
      opacity: 100,
      seed: 1,
      roundness: null,
      isDeleted: false,
      boundElements: null,
      updated: 1,
      link: null,
      locked: false,
      groupIds: [],
      frameId: null,
      index: null,
      version: 1,
      versionNonce: 1,
    },
  ],
  appState: {
    viewBackgroundColor: "#ffffff",
    scrollX: 999,
    scrollY: -777,
    zoom: { value: 0.2 },
    gridSize: null,
  },
  files: {},
};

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

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  const canvas = page.locator(
    ".excalidraw-editor-canvas .excalidraw canvas.interactive",
  );
  await expect(canvas).toHaveCount(1);
  await expect(canvas).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(900);
  return canvas;
}

/**
 * 读官方编辑器的当前 appState（scrollX / scrollY / zoom / 画布尺寸）。
 * 走 canvas 的 React fiber 向上找持有 Excalidraw `state` 的类组件实例——
 * 官方 `window.h` 探针只在 dev/test 模式注入，e2e 走 prod 构建不可用。
 */
async function readEditorAppState(page: Page) {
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

function elementsBounds(elements: Array<Record<string, unknown>>) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    if (el.isDeleted) continue;
    const x = Number(el.x);
    const y = Number(el.y);
    const w = Math.abs(Number(el.width));
    const h = Math.abs(Number(el.height));
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  }
  return { minX, minY, maxX, maxY };
}

test("旧视口文档进入编辑：内容适配居中，忽略文件自带 zoom / scroll（A-2.1）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(
      JSON.stringify(STALE_VIEWPORT_SCENE),
    )};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/stale-viewport.excalidraw");

  // 只读预览可见（行为不变：仍渲染内容，不带编辑视口）。
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  await enterEdit(page);

  const appState = await readEditorAppState(page);
  expect(appState).not.toBeNull();
  expect(appState!.zoom).not.toBe(0.2);

  // 元素包围盒中心（scene 坐标）→ 屏幕坐标，应 ≈ 画布中心。
  const bounds = elementsBounds(
    STALE_VIEWPORT_SCENE.elements as Array<Record<string, unknown>>,
  );
  const sceneCx = (bounds.minX + bounds.maxX) / 2;
  const sceneCy = (bounds.minY + bounds.maxY) / 2;
  const screenCx = (sceneCx + appState!.scrollX) * appState!.zoom;
  const screenCy = (sceneCy + appState!.scrollY) * appState!.zoom;
  const canvasCx = appState!.width / 2;
  const canvasCy = appState!.height / 2;
  // 官方 zoomToFit 以画布尺寸（含 UI offset）计算，容差 5%。
  expect(Math.abs(screenCx - canvasCx)).toBeLessThanOrEqual(
    appState!.width * 0.05,
  );
  expect(Math.abs(screenCy - canvasCy)).toBeLessThanOrEqual(
    appState!.height * 0.05,
  );

  // 全部内容落在画布内（含 padding 余量）。
  const pad = 8;
  expect((bounds.minX + appState!.scrollX) * appState!.zoom).toBeGreaterThan(
    -pad,
  );
  expect((bounds.minY + appState!.scrollY) * appState!.zoom).toBeGreaterThan(
    -pad,
  );
  expect((bounds.maxX + appState!.scrollX) * appState!.zoom).toBeLessThanOrEqual(
    appState!.width + pad,
  );
  expect((bounds.maxY + appState!.scrollY) * appState!.zoom).toBeLessThanOrEqual(
    appState!.height + pad,
  );
});

test("进入后手动缩放 / 平移照常，保存写回当前视口（A-2.1）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(
      JSON.stringify(STALE_VIEWPORT_SCENE),
    )};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/stale-viewport.excalidraw");

  const canvas = await enterEdit(page);
  const before = await readEditorAppState(page);

  // 手动缩放（⌘+'+'，需先聚焦画布）应改变视口。
  await canvas.click({ position: { x: 10, y: 10 } });
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+Equal");
  await page.waitForTimeout(400);
  const afterZoom = await readEditorAppState(page);
  expect(afterZoom!.zoom).not.toBe(before!.zoom);

  await page.keyboard.down("Space");
  await page.waitForTimeout(200);
  const canvasBox = (await page
    .locator(".excalidraw-editor-canvas .excalidraw canvas.interactive")
    .boundingBox())!;
  await page.mouse.move(
    canvasBox.x + canvasBox.width / 2,
    canvasBox.y + canvasBox.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    canvasBox.x + canvasBox.width / 2 + 60,
    canvasBox.y + canvasBox.height / 2 + 40,
    { steps: 6 },
  );
  await page.mouse.up();
  await page.keyboard.up("Space");
  await page.waitForTimeout(400);
  const afterPan = await readEditorAppState(page);
  expect(afterPan!.scrollX).not.toBe(afterZoom!.scrollX);
  expect(afterPan!.scrollY).not.toBe(afterZoom!.scrollY);

  // 保存：磁盘内容有效，且元素几何不变（视口不进 elements）。
  await page.getByTestId("excalidraw-save").click();
  await expect
    .poll(
      async () =>
        await page.evaluate(
          () =>
            (window as unknown as { __biaoyue_excalidraw_disk__?: string })
              .__biaoyue_excalidraw_disk__ ?? null,
        ),
      { timeout: 5000 },
    )
    .not.toBeNull();
  const saved = await page.evaluate(
    () =>
      JSON.parse(
        (window as unknown as { __biaoyue_excalidraw_disk__?: string })
          .__biaoyue_excalidraw_disk__ ?? "{}",
      ) as { elements?: Array<Record<string, unknown>> },
  );
  const savedRect = (saved.elements ?? []).find((e) => e.id === "r1");
  expect(savedRect).toBeTruthy();
  expect(Number(savedRect!.width)).toBe(600);
  expect(Number(savedRect!.height)).toBe(400);
});
