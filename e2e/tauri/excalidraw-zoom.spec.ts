import { test, expect, type Page } from "@playwright/test";
import {
  clickMenuEdit,
  expectMenuEditPresent,
} from "../helpers/excalidraw-menu-edit";

/**
 * 白板缩放：去自研缩放按钮 + ⌘+/⌘-/⌘0 生效（excalidraw-editor-3 1.10 / A-10.1、A-10.2）。
 *
 * 断言（功能语言）：
 * - 白板预览工具条不再出现自研缩放按钮（− % +），仍有「编辑」入口；
 * - 官方只读视图左下角缩放控件存在（.reset-zoom-button / .zoom-actions）；
 * - ⌘+ / ⌘- / ⌘0 在预览态经官方引擎缩放：官方缩放百分比变化 / 复位 100%；
 * - 编辑态同样生效；
 * - 全局字号 CSS 变量不变（不落到字号）；
 * - 分屏两格白板时只聚焦窗格 zoom 变。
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

/** 等只读预览 ready（官方引擎挂载完成）。 */
async function waitPreviewReady(page: Page) {
  await expect(
    page.locator('[data-testid="excalidraw-readonly-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
}

/**
 * 读官方引擎当前 zoom 值（React fiber 向上找持有 Excalidraw `state` 的类组件）。
 * 与布局无关：窄窗格（移动模式）官方不渲染左下角缩放条，但 appState.zoom 仍可读。
 */
async function readOfficialZoom(
  page: Page,
  canvasSelector: string,
): Promise<number | null> {
  return page.evaluate((sel) => {
    const canvas = document.querySelector(sel) as HTMLCanvasElement | null;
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
        return (state.zoom as { value: number }).value;
      }
      fiber = fiber.return as Record<string, unknown> | undefined;
    }
    return null;
  }, canvasSelector);
}

/** 只读视图 canvas 选择器（可选窗格）。 */
function readonlyCanvas(page: Page, paneId?: string) {
  const scope = paneId ? `[data-pane-id="${paneId}"] ` : "";
  return page.locator(`${scope}.excalidraw-readonly-canvas canvas.interactive`);
}

/** 编辑态 canvas 选择器。 */
function editorCanvas(page: Page) {
  return page.locator(
    ".excalidraw-editor-canvas .excalidraw canvas.interactive",
  );
}

/** 读全局字号 CSS 变量 --type-font-size（⌘± 不应改它）。 */
async function readerFontSize(page: Page) {
  return page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--type-font-size")
      .trim(),
  );
}

async function paneIds(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("[data-pane-id]")).map(
      (el) => el.getAttribute("data-pane-id") ?? "",
    ),
  );
}

test("预览无自研缩放按钮、仍有编辑入口与官方缩放控件（A-10.1）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");
  await waitPreviewReady(page);

  // 自研缩放条 / 按钮全部消失。
  await expect(page.getByTestId("viewer-zoom-bar")).toHaveCount(0);
  await expect(page.getByTestId("viewer-zoom-out")).toHaveCount(0);
  await expect(page.getByTestId("viewer-zoom-in")).toHaveCount(0);
  await expect(page.getByTestId("viewer-zoom-value")).toHaveCount(0);

  // 官方菜单「编辑」项保留。
  await expectMenuEditPresent(page);

  // 官方只读视图左下角缩放控件存在（宽窗格桌面布局）。
  await expect(page.locator(".excalidraw .zoom-actions")).toHaveCount(1);
  await expect(page.locator(".excalidraw .reset-zoom-button")).toHaveCount(1);
  expect(
    await readOfficialZoom(
      page,
      ".excalidraw-readonly-canvas canvas.interactive",
    ),
  ).toBeCloseTo(1, 5);
});

test("预览态 ⌘+/⌘-/⌘0 经官方引擎缩放，全局字号不变（A-10.2）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");
  await waitPreviewReady(page);

  const fontSizeBefore = await readerFontSize(page);
  const canvasSel = ".excalidraw-readonly-canvas canvas.interactive";
  await readonlyCanvas(page).click({ position: { x: 10, y: 10 } });
  await page.waitForTimeout(150);

  // ⌘+ 放大（官方步长 0.1 → 1.1）。
  await page.keyboard.press("Meta+Equal");
  await page.waitForTimeout(250);
  expect(await readOfficialZoom(page, canvasSel)).toBeCloseTo(1.1, 5);

  // ⌘- 缩小回 100%。
  await page.keyboard.press("Meta+Minus");
  await page.waitForTimeout(250);
  expect(await readOfficialZoom(page, canvasSel)).toBeCloseTo(1, 5);

  // ⌘0 复位：先放大再复位。
  await page.keyboard.press("Meta+Equal");
  await page.waitForTimeout(200);
  await page.keyboard.press("Meta+Equal");
  await page.waitForTimeout(200);
  expect(await readOfficialZoom(page, canvasSel)).not.toBeCloseTo(1, 5);
  await page.keyboard.press("Meta+Digit0");
  await page.waitForTimeout(250);
  expect(await readOfficialZoom(page, canvasSel)).toBeCloseTo(1, 5);

  // 全局字号不变。
  expect(await readerFontSize(page)).toBe(fontSizeBefore);
});

test("编辑态 ⌘+/⌘- 生效，全局字号不变（A-10.2）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");
  await waitPreviewReady(page);

  await clickMenuEdit(page);
  await expect(
    page.locator('[data-testid="excalidraw-editor-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
  await page.waitForTimeout(600);

  const fontSizeBefore = await readerFontSize(page);
  const canvasSel = ".excalidraw-editor-canvas .excalidraw canvas.interactive";

  expect(await readOfficialZoom(page, canvasSel)).toBeCloseTo(1, 5);

  await editorCanvas(page).click({ position: { x: 10, y: 10 } });
  await page.waitForTimeout(150);
  await page.keyboard.press("Meta+Equal");
  await page.waitForTimeout(250);
  expect(await readOfficialZoom(page, canvasSel)).toBeCloseTo(1.1, 5);

  await page.keyboard.press("Meta+Minus");
  await page.waitForTimeout(250);
  expect(await readOfficialZoom(page, canvasSel)).toBeCloseTo(1, 5);

  expect(await readerFontSize(page)).toBe(fontSizeBefore);
});

test("分屏两格白板：⌘+ 只缩放聚焦窗格（A-10.2）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/left.excalidraw");
  await expect(page.getByTestId("excalidraw-readonly-stage")).toHaveCount(1);
  await page.evaluate(() => {
    window.__biaoyue_store__.getState().splitPane("row");
  });
  await page.waitForTimeout(200);
  await openFile(page, "/Users/test/right.excalidraw");

  const ids = await paneIds(page);
  expect(ids.length).toBe(2);
  const [leftPane, rightPane] = ids;

  // 等两格只读视图都 ready（官方引擎挂载完成）。
  for (const pid of [leftPane, rightPane]) {
    await expect(
      page.locator(
        `[data-pane-id="${pid}"] [data-testid="excalidraw-readonly-host"][data-status="ready"]`,
      ),
    ).toHaveCount(1, { timeout: 20000 });
  }

  const leftSel = `[data-pane-id="${leftPane}"] .excalidraw-readonly-canvas canvas.interactive`;
  const rightSel = `[data-pane-id="${rightPane}"] .excalidraw-readonly-canvas canvas.interactive`;

  expect(await readOfficialZoom(page, leftSel)).toBeCloseTo(1, 5);
  expect(await readOfficialZoom(page, rightSel)).toBeCloseTo(1, 5);

  // 聚焦左格按 ⌘+：只有左格变。
  await page.evaluate((pid) => {
    window.__biaoyue_store__.getState().focusPane(pid);
  }, leftPane);
  await page.waitForTimeout(150);
  await page.keyboard.press("Meta+Equal");
  await page.waitForTimeout(250);
  expect(await readOfficialZoom(page, leftSel)).toBeCloseTo(1.1, 5);
  expect(await readOfficialZoom(page, rightSel)).toBeCloseTo(1, 5);

  // 聚焦右格按 ⌘+：右格变，左格保持 1.1。
  await page.evaluate((pid) => {
    window.__biaoyue_store__.getState().focusPane(pid);
  }, rightPane);
  await page.waitForTimeout(150);
  await page.keyboard.press("Meta+Equal");
  await page.waitForTimeout(250);
  expect(await readOfficialZoom(page, rightSel)).toBeCloseTo(1.1, 5);
  expect(await readOfficialZoom(page, leftSel)).toBeCloseTo(1.1, 5);
});
