import { test, expect, type Page } from "@playwright/test";
import {
  clickEditorMenuItem,
  clickMenuEdit,
  menuEditItem,
  menuItems,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";

/**
 * 内嵌只读白板的编辑入口移入官方主菜单第一项（excalidraw-editor-6 1.3 / A-3.1–A-3.4、#3324）。
 *
 * 断言（功能语言）：
 * - MD 编辑态内嵌白板展开画布左上角官方汉堡菜单：第一项为带铅笔图标的「编辑」，
 *   点击进入编辑（编辑宿主出现、目标路径页签）；
 * - 预览态内嵌白板同上；
 * - 块内独立「编辑白板」按钮无残留（testid / class 数量 = 0）；
 * - 不可编辑态（读失败）无编辑项且显示可读回退；
 * - 官方菜单其余项保留（「帮助」项 ≥1）；
 * - 零真实 console error（既有 asset 协议噪声过滤）。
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

const DOC_PATH = "/Users/test/embed-menu-edit.md";
const BOARD_PATH = "/Users/test/demo.excalidraw";
const MISSING_PATH = "/Users/test/missing.excalidraw";

function isKnownNoise(text: string): boolean {
  return text.includes("ERR_UNKNOWN_URL_SCHEME");
}

async function seedBoard(page: Page) {
  await page.evaluate(
    ([path, scene]) => {
      const w = window as unknown as Record<string, unknown>;
      const sceneJson = JSON.stringify(scene);
      w.__biaoyue_excalidraw_disk_map__ = { [path]: sceneJson };
      w.__biaoyue_excalidraw_source__ = sceneJson;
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
      ).__biaoyue_openFile__?.(p, d, "embed-menu-edit.md");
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

/** 内嵌白板宿主 scope（编辑态 widget / 预览态 host）。 */
function embedScope(page: Page, mode: "edit" | "preview") {
  return mode === "preview"
    ? page.locator(".preview-embed-excalidraw")
    : page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
}

async function waitEmbedReady(page: Page, scope: ReturnType<typeof embedScope>) {
  await expect(scope).toHaveCount(1);
  await expect(scope.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(500);
}

test("MD 编辑态内嵌白板：官方菜单第一项「编辑」带图标且进入编辑，块内按钮无残留（A-3.1 / A-3.2）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page);

  await openDoc(page, "edit");
  const scope = embedScope(page, "edit");
  await waitEmbedReady(page, scope);

  // 块内独立「编辑白板」按钮 / class 无残留。
  await expect(scope.getByTestId("embed-excalidraw-edit")).toHaveCount(0);
  await expect(scope.locator(".cm-embed-excalidraw-edit")).toHaveCount(0);
  await expect(page.locator(".cm-embed-excalidraw-edit")).toHaveCount(0);

  // 展开官方菜单：第一项「编辑」带 svg 图标。
  const menu = await openExcalidrawMainMenu(page, scope);
  const items = menuItems(menu);
  await expect(items.first()).toHaveText(/编辑/);
  const editItem = menuEditItem(menu);
  await expect(editItem).toHaveCount(1);
  await expect(editItem.locator("svg")).toHaveCount(1);

  // 官方菜单其余项保留：总数 ≥2 且官方「帮助」项 ≥1。
  expect(await items.count()).toBeGreaterThanOrEqual(2);
  await expect(menu.getByTestId("help-menu-item")).toHaveCount(1);

  // 点击第一项「编辑」→ 进入编辑态（编辑宿主出现）。
  await editItem.click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1, {
    timeout: 20000,
  });

  // 退出编辑回只读：内嵌菜单「编辑」项仍在，块内按钮仍无残留。
  await clickEditorMenuItem(
    page,
    "退出编辑",
    page.getByTestId("excalidraw-editor-canvas"),
  );
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);

  // 退出编辑后活动页签停在被编辑的白板页签；切回 md 页签再看内嵌菜单。
  await page.getByRole("tab", { name: "embed-menu-edit.md" }).click();
  await waitEmbedReady(page, scope);
  const menu2 = await openExcalidrawMainMenu(page, scope);
  await expect(menuEditItem(menu2)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu2).toHaveCount(0);
  await expect(scope.getByTestId("embed-excalidraw-edit")).toHaveCount(0);
  await expect(page.locator(".cm-embed-excalidraw-edit")).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
});

test("预览态内嵌白板：官方菜单第一项「编辑」带图标且进入编辑，块内按钮无残留（A-3.1 / A-3.2）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page);

  await openDoc(page, "preview");
  const scope = embedScope(page, "preview");
  await waitEmbedReady(page, scope);

  // 块内独立「编辑白板」按钮 / class 无残留。
  await expect(scope.getByTestId("embed-excalidraw-edit")).toHaveCount(0);
  await expect(scope.locator(".preview-embed-excalidraw-edit")).toHaveCount(0);
  await expect(page.locator(".preview-embed-excalidraw-edit")).toHaveCount(0);

  // 展开官方菜单：第一项「编辑」带 svg 图标。
  const menu = await openExcalidrawMainMenu(page, scope);
  const items = menuItems(menu);
  await expect(items.first()).toHaveText(/编辑/);
  const editItem = menuEditItem(menu);
  await expect(editItem).toHaveCount(1);
  await expect(editItem.locator("svg")).toHaveCount(1);
  expect(await items.count()).toBeGreaterThanOrEqual(2);
  await expect(menu.getByTestId("help-menu-item")).toHaveCount(1);

  // 点击第一项「编辑」→ 进入编辑态（编辑宿主出现）。
  await editItem.click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1, {
    timeout: 20000,
  });

  await clickEditorMenuItem(
    page,
    "退出编辑",
    page.getByTestId("excalidraw-editor-canvas"),
  );
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);

  // 退出编辑后活动页签停在被编辑的白板页签；切回 md 页签再看内嵌菜单。
  await page.getByRole("tab", { name: "embed-menu-edit.md" }).click();
  await waitEmbedReady(page, scope);
  const menu2 = await openExcalidrawMainMenu(page, scope);
  await expect(menuEditItem(menu2)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu2).toHaveCount(0);
  await expect(scope.getByTestId("embed-excalidraw-edit")).toHaveCount(0);
  await expect(page.locator(".preview-embed-excalidraw-edit")).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
});

test("不可编辑态（读失败）：无编辑项且显示可读回退（A-3.3）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page);
  await page.evaluate((p) => {
    (window as unknown as Record<string, unknown>).__biaoyue_excalidraw_fail__ = [
      p,
    ];
  }, MISSING_PATH);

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
      ).__biaoyue_openFile__?.(p, d, "embed-menu-edit.md");
    },
    [DOC_PATH, `![白板](${MISSING_PATH})\n`] as const,
  );
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setEditorMode: (x: string) => void } };
      }
    ).__biaoyue_store__.getState().setEditorMode(m);
  }, "edit");
  await page.waitForTimeout(600);

  const scope = embedScope(page, "edit");
  await expect(scope).toHaveCount(1);
  // 可读回退出现，无画布、无官方菜单触发按钮（无编辑项）。
  await expect(scope.locator(".cm-embed-fallback")).toHaveCount(1);
  await expect(scope.locator(".cm-embed-fallback")).not.toHaveText("");
  await expect(scope.locator(".excalidraw canvas")).toHaveCount(0);
  await expect(scope.getByTestId("main-menu-trigger")).toHaveCount(0);
  await expect(scope.getByTestId("embed-excalidraw-edit")).toHaveCount(0);
  await expect(page.locator(".cm-embed-excalidraw-edit")).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
});
