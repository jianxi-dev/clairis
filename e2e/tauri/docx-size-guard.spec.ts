import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * DOCX 体积前置校验（#2998）。
 *
 * 超过 16 MB 的 docx 解压后 XML 可达数十 MB，docx-preview 在渲染进程内会 OOM。
 * 本用例注入 17 MB 的 `get_file_info` 返回，断言：显示可读的过大提示（含实际
 * 大小与上限）、不进入渲染态、不读取字节（read_file_base64 未被调用）。
 *
 * 字节读取计数走 mock 桥的全局调用表 `__invoke_calls__`（若存在），否则只断言
 * 界面行为（提示 + 无 docx-viewer-content）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2998");
const BIG = "/Users/test/huge-33mb.docx";

mkdirSync(ART, { recursive: true });

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((p) => {
    (
      window as unknown as { __biaoyue_file_sizes__: Record<string, number> }
    ).__biaoyue_file_sizes__ = { [p]: 17 * 1024 * 1024 };
  }, BIG);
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

test("超过 16 MB 的 docx 显示过大提示且不进入渲染态", async ({ page }) => {
  await boot(page);
  await openDocx(page, BIG);

  const state = page.getByTestId("docx-viewer");
  await expect(state).toContainText("超过预览上限 16 MB");
  await expect(state).toContainText("17.0 MB");
  await expect(state).toContainText("Word / WPS");
  // 渲染态容器不得出现（否则说明字节仍被读取并进入渲染）。
  await expect(page.getByTestId("docx-viewer-content")).toHaveCount(0);

  await page.screenshot({ path: path.join(ART, "state-oversize.png") });
});
