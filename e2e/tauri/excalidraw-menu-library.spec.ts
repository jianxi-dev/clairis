import { test, expect, type Page } from "@playwright/test";
import {
  clickMenuEdit,
  menuActionItem,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";

/**
 * 官方菜单「保存到...」隐藏 + 素材库「浏览素材库」应用内浏览器打开
 * （excalidraw-editor-3 1.6 / A-6.1 A-6.2）。
 *
 * 断言（功能语言）：
 * - 编辑态展开官方汉堡菜单：无「保存到...」项；「导出图片...」项仍在；
 * - 打开素材库侧栏点「浏览素材库」：应用内新建浏览器页签，地址为官方素材库
 *   https 链接（libraries.excalidraw.com），不弹系统窗口；
 * - 负例：把同一按钮 href 伪造成 http://evil / https://evil.com 后点击，
 *   不新建浏览器页签、不触发外部打开。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DEFAULT_SCENE = `
  window.__biaoyue_excalidraw_scene__ = {
    elements: [
      { id: "rect-1", kind: "rectangle", x: 20, y: 20, width: 120, height: 60,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: null, fontSize: null, points: [] }
    ],
    diagnostics: []
  };
`;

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
  await clickMenuEdit(page);
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
  await page.waitForTimeout(500);
}

/** 当前 store 里 browser 页签的数量与路径。 */
function browserTabs(page: Page) {
  return page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { fileKind: string; path: string }>;
          };
        };
      }
    ).__biaoyue_store__;
    return Object.values(store.getState().tabs)
      .filter((t) => t.fileKind === "browser")
      .map((t) => t.path);
  });
}

/** 外部打开调用（open_file_external）记录。 */
function externalCalls(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __open_external_calls__?: string[] })
        .__open_external_calls__ ?? [],
  );
}

/** 打开素材库侧栏并返回「浏览素材库」按钮（官方默认侧栏触发按钮）。 */
async function openLibrary(page: Page) {
  const trigger = page.locator(".default-sidebar-trigger");
  await expect(trigger).toHaveCount(1);
  await trigger.click();
  const browse = page.locator(".library-menu-browse-button");
  await expect(browse).toHaveCount(1);
  return browse;
}

test("官方菜单无「保存到...」且「导出图片」可用", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/menu.excalidraw");
  await enterEdit(page);

  await page.getByTestId("main-menu-trigger").click();
  const menu = page.getByTestId("dropdown-menu");
  await expect(menu).toHaveCount(1);

  // 「保存到...」项数量严格 0（canvasActions.export:false 隐藏官方 Export）。
  await expect(
    menu.locator('[data-testid="json-export-button"]'),
  ).toHaveCount(0);
  await expect(menu.getByText("保存到...", { exact: true })).toHaveCount(0);

  // 「导出图片...」仍在且可点（官方 saveAsImage 默认启用）。
  const exportImage = menu.getByTestId("image-export-button");
  await expect(exportImage).toHaveCount(1);
  await exportImage.click();
  await expect(page.locator(".ImageExportModal")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);

  // 应用自带保存入口（官方菜单「保存」项）不变。
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  const menu2 = await openExcalidrawMainMenu(page);
  await expect(menuActionItem(menu2, "保存")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu2).toHaveCount(0);
});

test("素材库「浏览素材库」在应用内浏览器页签打开官方 https 链接", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/library.excalidraw");
  await enterEdit(page);

  const browse = await openLibrary(page);
  const before = await browserTabs(page);

  // 官方 href 指向 libraries.excalidraw.com（prod 常量）。
  const href = await browse.getAttribute("href");
  expect(href).toBeTruthy();
  expect(href!).toContain("libraries.excalidraw.com");

  await browse.click();

  // 应用内新建浏览器页签，路径 = 官方素材库 https 链接。
  await expect
    .poll(async () => (await browserTabs(page)).length)
    .toBe(before.length + 1);
  const after = await browserTabs(page);
  const opened = after.find((p) => p.includes("libraries.excalidraw.com"));
  expect(opened).toBeTruthy();
  expect(opened!).toMatch(/^https:\/\//);

  // 未走系统外部打开。
  expect(await externalCalls(page)).toEqual([]);
});

test("素材库「浏览素材库」负例：http / 非官方域名被拒绝", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/library-evil.excalidraw");
  await enterEdit(page);

  const browse = await openLibrary(page);
  const before = await browserTabs(page);

  // 伪造成 http://evil（非 https）→ 不新建页签、不外部打开。
  await page.evaluate(() => {
    const a = document.querySelector(
      ".library-menu-browse-button",
    ) as HTMLAnchorElement | null;
    if (a) a.href = "http://evil";
  });
  await browse.click();
  await page.waitForTimeout(300);
  expect((await browserTabs(page)).length).toBe(before.length);
  expect(await externalCalls(page)).toEqual([]);

  // 伪造成 https://evil.com（非官方域名）→ 同样拒绝。
  await page.evaluate(() => {
    const a = document.querySelector(
      ".library-menu-browse-button",
    ) as HTMLAnchorElement | null;
    if (a) a.href = "https://evil.com";
  });
  await browse.click();
  await page.waitForTimeout(300);
  expect((await browserTabs(page)).length).toBe(before.length);
  expect(await externalCalls(page)).toEqual([]);
});
