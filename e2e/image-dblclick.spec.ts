import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { makePngDataUrl } from "./helpers/png";

/**
 * #1924（change=video-player-ux-batch25/1.1）独立图片页签默认内嵌，双击进入查看层。
 *
 * A-1.1：打开独立图片页签默认呈现内嵌预览（image-preview-img 可见），不自动进查看层
 *        （img-maximize 数量为 0）。
 * A-1.2：双击内嵌图 → 进入查看层（img-maximize 出现）；Esc / 关闭按钮 → 回内嵌
 *        （img-maximize 数量回 0，image-preview-img 仍可见）。
 *
 * 断言走真实 dblclick / 键盘事件与放大层公共 DOM，不断言内部函数。
 */

const ART = path.resolve(process.cwd(), ".artifacts/1924");
mkdirSync(ART, { recursive: true });

const IMG = makePngDataUrl(1200, 800, [90, 140, 200]);

interface BridgeState {
  setEditorMode: (mode: string) => void;
}
interface BridgeWindow extends Window {
  __biaoyue_openFile__: (
    path: string,
    content: string,
    title: string,
  ) => boolean;
  __biaoyue_store__: { getState: () => BridgeState };
}

async function openStandaloneImage(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // asset:// 在 mock 浏览器无处理器：把 convertFileSrc 重写成真实 data URL，
  // 图片才加载得出 intrinsic 尺寸（放大层要呈现该图）。
  await page.addInitScript((src: string) => {
    const win = window as unknown as Record<string, any>;
    win.__TAURI_INTERNALS__.convertFileSrc = () => src;
  }, IMG);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const win = window as unknown as BridgeWindow;
    win.__biaoyue_openFile__("/Users/test/photo.png", "", "photo.png");
    win.__biaoyue_store__.getState().setEditorMode("preview");
  });
}

test("默认内嵌：打开图片页签不自动进查看层", async ({ page }) => {
  await openStandaloneImage(page);

  await expect(page.getByTestId("image-preview-img")).toHaveCount(1, {
    timeout: 5000,
  });
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "01-inline-default.png") });
});

test("双击内嵌图进入查看层，Esc 回内嵌", async ({ page }) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  await expect(img).toHaveCount(1, { timeout: 5000 });

  await img.dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1, {
    timeout: 5000,
  });
  await page.screenshot({ path: path.join(ART, "02-dblclick-viewer.png") });

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
  await expect(page.getByTestId("image-preview-img")).toHaveCount(1);
  await page.screenshot({ path: path.join(ART, "03-esc-back-inline.png") });
});

test("双击进入后关闭按钮回内嵌", async ({ page }) => {
  await openStandaloneImage(page);
  const img = page.getByTestId("image-preview-img");
  await expect(img).toHaveCount(1, { timeout: 5000 });

  await img.dblclick();
  await expect(page.getByTestId("img-maximize")).toHaveCount(1, {
    timeout: 5000,
  });

  await page.getByTestId("img-max-close").click();
  await expect(page.getByTestId("img-maximize")).toHaveCount(0);
  await expect(page.getByTestId("image-preview-img")).toHaveCount(1);
});
