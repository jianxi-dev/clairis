import { test, expect, type Page } from "@playwright/test";
import {
  clickEditorMenuItem,
  clickMenuEdit,
  menuItems,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";

/**
 * 所有白板视图隐藏右下角官方帮助按钮（excalidraw-editor-6 1.4 / A-4.1–A-4.3、#3325）。
 *
 * 断言（功能语言）：
 * - 页签预览、编辑态、MD 编辑态内嵌、预览态内嵌四类视图右下角官方帮助按钮
 *   （button.help-icon）computed display = none（不占位、无残留空白）；
 * - 官方菜单「帮助」项仍在（≥1），点击打开帮助弹窗（弹窗可见）后可关闭（弹窗 0）；
 * - 快捷键 ? 同样打开 / 关闭帮助弹窗（官方机制不删）；
 * - 画布布局 bounds 变化 = 0（隐藏前后 .excalidraw 根 bounds 一致）；
 * - 四类视图打开 / 操作全程零真实 console error（既有 asset 协议噪声过滤）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SCENE = {
  type: "excalidraw",
  version: 2,
  source: "biaoyue",
  elements: [
    {
      id: "rect-1",
      type: "rectangle",
      x: 20,
      y: 20,
      width: 120,
      height: 60,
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
  appState: { viewBackgroundColor: "white", gridSize: null },
  files: {},
};

const DOC_PATH = "/Users/test/help-icon-hidden.md";
const BOARD_PATH = "/Users/test/help-icon-hidden.excalidraw";

function isKnownNoise(text: string): boolean {
  return text.includes("ERR_UNKNOWN_URL_SCHEME");
}

function watchConsoleErrors(page: Page): string[] {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  return consoleErrors;
}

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
  await page.waitForTimeout(400);
}

async function seedBoard(page: Page) {
  await page.evaluate(
    ([path, scene]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__biaoyue_excalidraw_disk_map__ = { [path]: JSON.stringify(scene) };
      w.__biaoyue_excalidraw_source__ = JSON.stringify(scene);
    },
    [BOARD_PATH, SCENE] as const,
  );
}

async function openDoc(page: Page, mode: "edit" | "preview") {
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
      ).__biaoyue_openFile__?.(p, d, "help-icon-hidden.md");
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

/** 官方帮助按钮（button.help-icon）在作用域内的数量与 computed display。 */
async function helpIconState(page: Page, scope?: ReturnType<typeof page.locator>) {
  const root = scope ?? page.locator(".excalidraw").first();
  return root.evaluate((el) => {
    const btn = el.querySelector<HTMLElement>("button.help-icon");
    if (!btn) return { count: 0, display: null as string | null };
    return { count: 1, display: getComputedStyle(btn).display };
  });
}

/** 官方 .excalidraw 根尺寸（宽 / 高）。
 *  隐藏帮助按钮只应影响右下角 footer 占位，不应改变画布可用尺寸；
 *  打开 / 关闭帮助弹窗（官方重排）后宽高须一致。 */
async function excalidrawBounds(page: Page, scope?: ReturnType<typeof page.locator>) {
  const root = scope ?? page.locator(".excalidraw").first();
  return root.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { width: r.width, height: r.height };
  });
}

/** 打开帮助弹窗（经官方菜单「帮助」项），返回弹窗定位器。 */
async function openHelpDialog(page: Page, scope?: ReturnType<typeof page.locator>) {
  const menu = await openExcalidrawMainMenu(page, scope);
  const help = menu.getByTestId("help-menu-item");
  await expect(help).toHaveCount(1);
  await help.click();
  const dialog = page.locator(".excalidraw .Modal.HelpDialog");
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toBeVisible();
  return dialog;
}

/** 关闭帮助弹窗（Esc）。 */
async function closeHelpDialog(page: Page, dialog: ReturnType<typeof page.locator>) {
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

test("页签预览：右下角帮助按钮隐藏（display:none），菜单「帮助」项仍可开 / 关弹窗（A-4.1 / A-4.2）", async ({
  page,
}) => {
  const consoleErrors = watchConsoleErrors(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/help-icon-preview.excalidraw");
  await expect(
    page.locator('[data-testid="excalidraw-readonly-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
  await expect(
    page.locator(".excalidraw-readonly-canvas canvas.interactive").first(),
  ).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(600);

  // 帮助按钮隐藏（display:none，不占位）。
  const before = await excalidrawBounds(page);
  const icon = await helpIconState(page);
  expect(icon.count).toBe(1);
  expect(icon.display).toBe("none");

  // 官方菜单「帮助」项 ≥1，点击打开帮助弹窗后可关闭。
  const dialog = await openHelpDialog(page);
  await closeHelpDialog(page, dialog);

  // 隐藏后画布布局 bounds 变化 = 0。
  const after = await excalidrawBounds(page);
  expect(after).toEqual(before);

  expect(consoleErrors).toEqual([]);
});

test("编辑态：右下角帮助按钮隐藏（display:none），菜单「帮助」项与 ? 快捷键均可开 / 关弹窗（A-4.1 / A-4.2）", async ({
  page,
}) => {
  const consoleErrors = watchConsoleErrors(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/help-icon-edit.excalidraw");
  await clickMenuEdit(page);
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1, {
    timeout: 20000,
  });
  await expect(
    page.locator(".excalidraw-editor-canvas canvas.interactive").first(),
  ).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(600);

  const scope = page.getByTestId("excalidraw-editor-canvas");
  const before = await excalidrawBounds(page, scope);
  const icon = await helpIconState(page, scope);
  expect(icon.count).toBe(1);
  expect(icon.display).toBe("none");

  // 菜单「帮助」项打开 / 关闭。
  const dialog = await openHelpDialog(page, scope);
  await closeHelpDialog(page, dialog);

  // 快捷键 ? 打开 / 关闭（官方 toggleShortcuts；画布焦点在编辑宿主内）。
  await page.locator(".excalidraw-editor-canvas canvas.interactive").first().click({
    position: { x: 5, y: 5 },
  });
  await page.keyboard.press("?");
  const dialog2 = page.locator(".excalidraw .Modal.HelpDialog");
  await expect(dialog2).toHaveCount(1);
  await expect(dialog2).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog2).toHaveCount(0);

  const after = await excalidrawBounds(page, scope);
  expect(after).toEqual(before);

  expect(consoleErrors).toEqual([]);
});

test("MD 编辑态内嵌：右下角帮助按钮隐藏（display:none），菜单「帮助」项仍可开 / 关弹窗（A-4.1 / A-4.2）", async ({
  page,
}) => {
  const consoleErrors = watchConsoleErrors(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page);
  await openDoc(page, "edit");
  const scope = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(scope).toHaveCount(1);
  await expect(scope.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(600);

  const before = await excalidrawBounds(page, scope);
  const icon = await helpIconState(page, scope);
  expect(icon.count).toBe(1);
  expect(icon.display).toBe("none");

  const dialog = await openHelpDialog(page, scope);
  await closeHelpDialog(page, dialog);

  const after = await excalidrawBounds(page, scope);
  expect(after).toEqual(before);

  expect(consoleErrors).toEqual([]);
});

test("预览态内嵌：右下角帮助按钮隐藏（display:none），菜单「帮助」项仍可开 / 关弹窗（A-4.1 / A-4.2）", async ({
  page,
}) => {
  const consoleErrors = watchConsoleErrors(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page);
  await openDoc(page, "preview");
  const scope = page.locator(".preview-embed-excalidraw");
  await expect(scope).toHaveCount(1);
  await expect(scope.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(600);

  const before = await excalidrawBounds(page, scope);
  const icon = await helpIconState(page, scope);
  expect(icon.count).toBe(1);
  expect(icon.display).toBe("none");

  const dialog = await openHelpDialog(page, scope);
  await closeHelpDialog(page, dialog);

  const after = await excalidrawBounds(page, scope);
  expect(after).toEqual(before);

  expect(consoleErrors).toEqual([]);
});
