import { test, expect, type Page } from "@playwright/test";
import {
  clickMenuEdit,
  expectMenuEditAbsent,
  menuEditItem,
  menuItems,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";

/**
 * 预览态编辑入口移入左上角官方菜单第一项（excalidraw-editor-6 1.1 / A-1.1、A-1.2、#3322）。
 *
 * 断言（功能语言）：
 * - 预览态展开画布左上角官方汉堡菜单：第一项为带铅笔图标的「编辑」，点击进入编辑；
 * - 顶部画布外原独立「编辑」按钮 / 按钮区无残留（class 与 testid 均 0）；
 * - 官方菜单其余项保留（菜单项总数 ≥2 且官方「帮助」项 ≥1）；
 * - 只读不可编辑（锁定）态展开菜单无「编辑」项，只读原因提示仍在；
 * - 零真实 console error（既有 asset 协议噪声过滤）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SCENE = {
  elements: [
    {
      id: "rect-1",
      kind: "rectangle",
      x: 20,
      y: 20,
      width: 120,
      height: 60,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      text: null,
      fontSize: null,
      points: [],
    },
  ],
  diagnostics: [],
};

const DEFAULT_SCENE = `
  window.__biaoyue_excalidraw_scene__ = ${JSON.stringify(SCENE)};
`;

function isKnownNoise(text: string): boolean {
  return text.includes("ERR_UNKNOWN_URL_SCHEME");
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

async function waitPreviewReady(page: Page) {
  await expect(
    page.locator('[data-testid="excalidraw-readonly-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
  await expect(
    page.locator(".excalidraw-readonly-canvas canvas.interactive").first(),
  ).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(600);
}

async function bareLockedMd(page: Page): Promise<string> {
  return page.evaluate((scene) => {
    const sceneText = JSON.stringify(scene, null, 2);
    const LZ = (window as unknown as { LZString: { compressToBase64(s: string): string } })
      .LZString;
    const compact = LZ.compressToBase64(sceneText);
    const parts: string[] = [];
    for (let i = 0; i < compact.length; i += 256)
      parts.push(compact.slice(i, i + 256));
    return [
      "---",
      "",
      "excalidraw-plugin: locked",
      "",
      "---",
      "",
      "## Drawing",
      "```compressed-json",
      parts.join("\n\n"),
      "```",
    ].join("\n");
  }, SCENE);
}

async function seedDisk(page: Page, text: string) {
  await page.evaluate((t) => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_excalidraw_disk__ = t;
    w.__biaoyue_excalidraw_disk_sha__ = null;
  }, text);
}

test("预览态官方菜单第一项「编辑」带图标且进入编辑，顶部独立按钮无残留（A-1.1 / A-1.2）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/preview-menu-edit.excalidraw");
  await waitPreviewReady(page);

  // 顶部画布外独立「编辑」按钮 / 按钮区无残留。
  await expect(page.locator(".excalidraw-edit-entry")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);

  // 展开官方菜单：第一项「编辑」带 svg 图标。
  const menu = await openExcalidrawMainMenu(page);
  const items = menuItems(menu);
  await expect(items.first()).toHaveText(/编辑/);
  const editItem = menuEditItem(menu);
  await expect(editItem).toHaveCount(1);
  await expect(editItem.locator("svg")).toHaveCount(1);

  // 官方菜单其余项保留：总数 ≥2 且官方「帮助」项 ≥1。
  expect(await items.count()).toBeGreaterThanOrEqual(2);
  await expect(menu.getByTestId("help-menu-item")).toHaveCount(1);

  // 点击第一项「编辑」→ 进入编辑态。
  await editItem.click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1, {
    timeout: 20000,
  });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);

  // 退出编辑回预览：菜单「编辑」项仍在，独立按钮仍无残留。
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await expect(page.locator(".excalidraw-edit-entry")).toHaveCount(0);
  const menu2 = await openExcalidrawMainMenu(page);
  await expect(menuEditItem(menu2)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu2).toHaveCount(0);

  expect(consoleErrors).toEqual([]);
});

test("只读不可编辑（锁定）态：菜单无「编辑」项，只读原因提示仍在（A-1.2）", async ({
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
  const md = await bareLockedMd(page);
  await seedDisk(page, md);
  await openFile(page, "/Users/test/locked.excalidraw.md");
  await waitPreviewReady(page);

  await expect(page.getByTestId("excalidraw-readonly-reason")).toContainText(
    "锁定",
  );
  await expect(page.locator(".excalidraw-edit-entry")).toHaveCount(0);
  await expectMenuEditAbsent(page);

  expect(consoleErrors).toEqual([]);
});
