import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * 椭圆 / 菱形绑定文字双击编辑不变形（excalidraw-editor-3 1.4 / A-4.1 A-4.2）。
 *
 * 断言（功能语言）：
 * - 真实 dazuka 场景进入编辑，双击椭圆中央进入文字编辑后保存：椭圆仍是
 *   100x50，文字「制定计划」仍单行；
 * - 双击菱形中央后保存：菱形仍 100x50，文字「发现问题」仍单行；
 * - 矩形绑定文字（risk_level_box 180x50）与多行文本保存往返保留；
 * - 官方引擎产物已打构建期补丁：bound-text reflow 公式不再对椭圆 / 菱形
 *   用内接矩形缩减（旧公式残留 = 0）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

/** 含多行绑定文字与矩形的最小场景（回归夹具）。 */
const REGRESSION_SCENE = {
  type: "excalidraw",
  version: 2,
  source: "biaoyue",
  elements: [
    {
      id: "rect-1",
      type: "rectangle",
      x: 100,
      y: 100,
      width: 200,
      height: 60,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 2,
      strokeStyle: "solid",
      roughness: 1,
      opacity: 100,
      seed: 11,
      roundness: null,
      isDeleted: false,
      boundElements: [{ id: "text-rect", type: "text" }],
      updated: 1,
      link: null,
      locked: false,
      groupIds: [],
      frameId: null,
      index: null,
      version: 1,
      versionNonce: 11,
      customData: undefined,
    },
    {
      id: "text-rect",
      type: "text",
      x: 120,
      y: 118,
      width: 160,
      height: 40,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      seed: 12,
      version: 1,
      versionNonce: 12,
      isDeleted: false,
      groupIds: [],
      boundElements: [],
      link: null,
      locked: false,
      containerId: "rect-1",
      text: "第一行\n第二行",
      originalText: "第一行\n第二行",
      fontSize: 16,
      fontFamily: 3,
      textAlign: "center",
      verticalAlign: "middle",
      lineHeight: 1.25,
      autoResize: true,
      index: null,
      frameId: null,
      roundness: null,
      updated: 1,
      hasTextLink: false,
      rawText: "",
    },
  ],
  appState: {
    viewBackgroundColor: "#ffffff",
    scrollX: 0,
    scrollY: 0,
    zoom: { value: 1 },
    gridSize: null,
  },
  files: {},
};

async function openFile(page: Page, filePath: string) {
  await page.evaluate((p) => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (path: string, content: string, title: string) => void;
      }
    ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
  }, filePath);
  await page.waitForTimeout(300);
}

function installProbe(page: Page) {
  const state = { external: [] as string[], csp: [] as string[] };
  page.on("request", (r) => {
    const url = r.url();
    if (
      !url.startsWith("http://localhost") &&
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("data:") &&
      !url.startsWith("blob:")
    ) {
      state.external.push(url);
    }
  });
  return state;
}

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(800);
  return canvas.first();
}

async function diskText(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_disk__?: string | null })
        .__biaoyue_excalidraw_disk__ ?? null,
  );
}

function sceneOf(text: string) {
  return JSON.parse(text) as {
    elements: Array<Record<string, unknown>>;
  };
}

/** 场景坐标 → 画布像素（官方 viewport = (scene + scroll) * zoom）。 */
function toScreen(
  box: { x: number; y: number },
  appState: { scrollX?: number; scrollY?: number; zoom?: { value: number } },
  sx: number,
  sy: number,
) {
  const zoom = appState.zoom?.value ?? 1;
  return {
    x: box.x + (sx + (appState.scrollX ?? 0)) * zoom,
    y: box.y + (sy + (appState.scrollY ?? 0)) * zoom,
  };
}

/**
 * 读官方编辑器当前 appState（scrollX / scrollY / zoom / 画布尺寸）。
 * 进入编辑时官方 `scrollToContent` 会按内容适配视口，文件自带的 scroll / zoom
 * 被忽略，故坐标换算必须读实时 appState，不能用文件里的 appState。
 */
function readEditorAppState(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector(
      ".excalidraw canvas.interactive",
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

test("真实 dazuka：双击椭圆 / 菱形后容器 100x50 不变、文字单行（A-4.1 A-4.2）", async ({
  page,
}) => {
  const probe = installProbe(page);
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  const disk = readFileSync(DAZUKA_PATH, "utf8");
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(disk)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/dazuka.excalidraw");

  const canvas = await enterEdit(page);
  const box = (await canvas.boundingBox())!;
  const appState = (await readEditorAppState(page))!;
  const before = sceneOf((await diskText(page))!);
  const beforeEllipse = before.elements.find((e) => e.id === "hidden_start");
  const beforeDiamond = before.elements.find((e) => e.id === "hidden_decision");
  const beforeRect = before.elements.find((e) => e.id === "risk_level_box");
  expect([beforeEllipse?.width, beforeEllipse?.height]).toEqual([100, 50]);
  expect([beforeDiamond?.width, beforeDiamond?.height]).toEqual([100, 50]);
  expect([beforeRect?.width, beforeRect?.height]).toEqual([180, 50]);

  // 双击椭圆中央（scene 670,445）进入文字编辑，再提交并保存。
  const ellipse = toScreen(box, appState, 670, 445);
  await page.mouse.dblclick(ellipse.x, ellipse.y);
  await expect(page.locator(".excalidraw-wysiwyg")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await page.getByTestId("excalidraw-save").click();
  await expect
    .poll(async () => (await diskText(page)) !== disk, { timeout: 5000 })
    .toBe(true);

  const afterEllipse = sceneOf((await diskText(page))!);
  const ellipseEl = afterEllipse.elements.find((e) => e.id === "hidden_start");
  const ellipseText = afterEllipse.elements.find((e) => e.id === "kOMXG6gO");
  expect([ellipseEl?.width, ellipseEl?.height]).toEqual([100, 50]);
  expect(String(ellipseText?.text)).toBe("制定计划");
  expect(String(ellipseText?.text)).not.toContain("\n");

  // 双击菱形中央（scene 990,445）。
  const diamond = toScreen(box, appState, 990, 445);
  await page.mouse.dblclick(diamond.x, diamond.y);
  await expect(page.locator(".excalidraw-wysiwyg")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await page.getByTestId("excalidraw-save").click();
  await page.waitForTimeout(800);

  const afterDiamond = sceneOf((await diskText(page))!);
  const diamondEl = afterDiamond.elements.find((e) => e.id === "hidden_decision");
  const diamondText = afterDiamond.elements.find((e) => e.id === "35FDhyJh");
  expect([diamondEl?.width, diamondEl?.height]).toEqual([100, 50]);
  expect(String(diamondText?.text)).toBe("发现问题");
  expect(String(diamondText?.text)).not.toContain("\n");

  // 矩形绑定文字回归：尺寸与文字保留。
  const rectEl = afterDiamond.elements.find((e) => e.id === "risk_level_box");
  const rectText = afterDiamond.elements.find((e) => e.id === "9cyJs0WE");
  expect([rectEl?.width, rectEl?.height]).toEqual([180, 50]);
  expect(String(rectText?.text)).toBe("蓝/黄/橙 三级");

  expect(probe.external).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

test("多行绑定文字保存往返保留换行（回归）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(
      JSON.stringify(REGRESSION_SCENE),
    )};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/regression.excalidraw");

  const canvas = await enterEdit(page);
  await canvas.click({ position: { x: 1, y: 1 } });
  await page.getByTestId("excalidraw-save").click();
  await page.waitForTimeout(800);

  const saved = sceneOf((await diskText(page))!);
  const rectEl = saved.elements.find((e) => e.id === "rect-1");
  const textEl = saved.elements.find((e) => e.id === "text-rect");
  expect([rectEl?.width, rectEl?.height]).toEqual([200, 60]);
  expect(String(textEl?.text)).toBe("第一行\n第二行");
  expect(String(textEl?.originalText)).toBe("第一行\n第二行");
});

test("官方产物已打 bound-text reflow 补丁（旧公式残留 = 0）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const chunkUrl = `${APP_URL}/node_modules/@excalidraw/excalidraw/dist/prod/chunk-K2UTITRG.js`;
  const report = await page.evaluate(async (url) => {
    const text = await (await fetch(url)).text();
    return {
      hasOldEllipse: text.includes("Math.round(n/2*Math.sqrt(2))-Se*2"),
      hasOldDiamond: text.includes('e.type==="diamond"?Math.round(n/2)-Se*2'),
      hasNew: text.includes("return n-Se*2}"),
    };
  }, chunkUrl);
  expect(report.hasOldEllipse).toBe(false);
  expect(report.hasOldDiamond).toBe(false);
  expect(report.hasNew).toBe(true);
});
