import { test, expect, type Page } from "@playwright/test";

/**
 * 预览态官方菜单隐藏「保存到...」（excalidraw-editor-4 1.1 / A-1.1、#3292）。
 *
 * 断言（功能语言）：
 * - 只读预览态展开官方汉堡菜单：无「保存到...」项（空弹窗不再出现）；
 *   「导出图片...」项仍在且可点开导出弹窗；
 * - 进入编辑态后同一菜单不回归：仍无「保存到...」、「导出图片...」仍在；
 * - 关闭菜单后无残留菜单节点。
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

async function waitPreviewReady(page: Page) {
  await expect(
    page.locator('[data-testid="excalidraw-readonly-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
  await expect(
    page.locator(".excalidraw-readonly-canvas canvas.interactive").first(),
  ).toBeVisible({ timeout: 15000 });
  await page.waitForTimeout(600);
}

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas).toHaveCount(1);
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(900);
}

/** 展开官方汉堡菜单并断言「保存到...」隐藏、「导出图片...」可用。 */
async function assertMenu(page: Page) {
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
  await expect(page.locator(".ImageExportModal")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
}

test("预览态官方菜单无「保存到...」且「导出图片」可用，编辑态不回归（A-1.1）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/readonly-menu.excalidraw");
  await waitPreviewReady(page);

  // 只读预览态：菜单无「保存到...」，「导出图片...」可用。
  await assertMenu(page);

  // 进入编辑态：同一菜单不回归。
  await enterEdit(page);
  await assertMenu(page);

  // 关闭后无残留菜单节点。
  await expect(page.getByTestId("dropdown-menu")).toHaveCount(0);
});
