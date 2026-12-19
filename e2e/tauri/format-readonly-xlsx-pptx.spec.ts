import { test, expect } from "@playwright/test";
import { expectNoModeToggleInMenu } from "../helpers/pane-mode";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function openFile(
  page: import("@playwright/test").Page,
  path: string,
  content: string,
) {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, c, p.split("/").pop() ?? p);
    },
    [path, content],
  );
  await page.waitForTimeout(300);
}

test("打开 .xlsx 路由到只读表格 viewer（sheet 名 / 行 / 格值可见，不进 CM6）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/report.xlsx", "");

  const viewer = page.getByTestId("xlsx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(page.getByTestId("xlsx-sheet-tab")).toHaveText("Sheet1");
  const cells = page.getByTestId("xlsx-cell");
  await expect(cells).toHaveCount(4);
  await expect(cells.nth(0)).toHaveText("姓名");
  await expect(cells.nth(3)).toHaveText("95");

  // 只读：CM6 容器隐藏且未装载内容、无 contenteditable / 文本输入控件
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
  await expect(cm.locator(".cm-content")).toHaveText("");
  await expect(page.locator("textarea")).toHaveCount(0);

  // 页签无编辑 / 源码切换入口（模式按钮隐藏，与媒体类同构）
  await expectNoModeToggleInMenu(page);
});

test("打开 .pptx 路由到只读幻灯片 viewer（每页标题 / 文本块可见，不进 CM6）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/slides.pptx", "");

  const viewer = page.getByTestId("pptx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(page.getByTestId("pptx-slide")).toHaveCount(2);
  await expect(page.getByTestId("pptx-title").nth(0)).toHaveText("第一页标题");
  await expect(page.getByTestId("pptx-block")).toHaveCount(3);

  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
  await expect(cm.locator(".cm-content")).toHaveText("");
  await expect(page.locator("textarea")).toHaveCount(0);
  await expectNoModeToggleInMenu(page);
});

test("损坏 .xlsx 显示可读错误态（不崩、不显示二进制）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_xlsx_fail__ = ["/Users/test/broken.xlsx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/broken.xlsx", "");

  const viewer = page.getByTestId("xlsx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(viewer).toContainText("不是有效的 Excel 表格");
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
});

test("损坏 .pptx 显示可读错误态（不崩、不显示二进制）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pptx_fail__ = ["/Users/test/broken.pptx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/broken.pptx", "");

  const viewer = page.getByTestId("pptx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(viewer).toContainText("不是有效的 PPT 演示");
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
});

test("xlsx / pptx 页签不可保存（Cmd+S 不写盘、字节不变）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  for (const path of ["/Users/test/report.xlsx", "/Users/test/slides.pptx"]) {
    await openFile(page, path, "");
    const viewer = path.endsWith(".xlsx")
      ? page.getByTestId("xlsx-viewer")
      : page.getByTestId("pptx-viewer");
    await expect(viewer).toHaveCount(1);

    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__saved_files__ = {};
      w.__save_calls__ = [];
    });
    await page.keyboard.press("Meta+s");
    await page.waitForTimeout(400);

    const saved = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return (w.__save_calls__ as unknown[])?.length ?? 0;
    });
    expect(saved).toBe(0);
  }
});
