import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3087");

mkdirSync(ART, { recursive: true });

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

async function openDocx(page: Page, filePath: string) {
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
}

test("流式路径：片 0 容器渲染、正文可读、无错误态", async ({ page }) => {
  await boot(page);
  await openDocx(page, "/Users/test/stream.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });
  await expect(content.locator('[data-slice="0"]')).toHaveCount(1);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await expect(content).toContainText("Synthetic fixture");

  await page.screenshot({ path: path.join(ART, "stream-slice-0.png") });
});

test("回退路径：manifest 失败仍渲染全量、无错误态、无片容器", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_docx_stream_fail__ = ["/Users/test/fallback.docx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openDocx(page, "/Users/test/fallback.docx");
  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await expect(content.locator('[data-slice="0"]')).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "fallback-full-render.png") });
});

test("损坏文件错误态：字节损坏不白屏，错误态可读", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_asset_fetch_fail__ = ["/Users/test/corrupt.docx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openDocx(page, "/Users/test/corrupt.docx");
  const shell = page.getByTestId("docx-viewer");
  await expect(shell.locator(".docx-error")).toBeVisible({
    timeout: 20000,
  });
  await expect(page.getByTestId("docx-viewer-content")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "corrupt-error-state.png") });
});

test("缓存重开：二次打开同一 docx 内容恢复、无错误态", async ({ page }) => {
  await boot(page);
  await openDocx(page, "/Users/test/cache.docx");
  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });

  // 切走再切回（缓存命中路径）：内容恢复、无错误态。
  await openDocx(page, "/Users/test/other.md");
  await openDocx(page, "/Users/test/cache.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
    { timeout: 20000 },
  );
  await expect(page.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "cache-reopen.png") });
});
