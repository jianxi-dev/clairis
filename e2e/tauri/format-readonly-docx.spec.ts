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

test("打开 .docx 路由到只读 viewer（标题 / 段落 / 表格可见，不进 CM6）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/report.docx", "");

  const viewer = page.getByTestId("docx-viewer");
  await expect(viewer).toHaveCount(1);
  // 新视觉层由 docx-preview 渲染：标题走 docx_heading1 样式类（非 h1 标签），
  // 正文段落 / 表格单元格按 OOXML 还原。
  await expect(viewer.locator("p.docx_heading1")).toHaveText(
    "Sample Fidelity Document",
  );
  // 页眉段落是第一个 p；正文段落按文本定位。
  await expect(
    viewer
      .locator("p", { hasText: "Synthetic fixture for DOCX fidelity tests." })
      .first(),
  ).toBeVisible();
  await expect(viewer.locator("td").first()).toHaveText(
    "Merged header across three columns",
  );

  // 只读：CM6 容器隐藏且未装载内容、无 contenteditable / 文本输入控件
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
  await expect(cm.locator(".cm-content")).toHaveText("");
  await expect(page.locator("textarea")).toHaveCount(0);

  // 页签无编辑 / 源码切换入口（模式按钮隐藏，与媒体类同构）
  await expectNoModeToggleInMenu(page);
});

test("损坏 .docx 显示可读错误态（不崩、不显示二进制）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_docx_fail__ = ["/Users/test/broken.docx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/broken.docx", "");

  const viewer = page.getByTestId("docx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(viewer).toContainText("不是有效的 Word 文档");
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
});

test("docx 页签不可保存（Cmd+S 不写盘、字节不变）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/report.docx", "");
  await expect(page.getByTestId("docx-viewer")).toHaveCount(1);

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
});

test("docx 查看缩放：Cmd+= / Cmd+0 只缩放文档本体，正文左对齐段落两端对齐", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/report.docx", "");
  const viewer = page.getByTestId("docx-viewer");
  await expect(viewer).toContainText("Sample Fidelity Document");
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("100%");

  const paragraph = viewer
    .locator("p", { hasText: "Synthetic fixture for DOCX fidelity tests." })
    .first();
  // enhanceDocxLayout：左对齐初始段落改为两端对齐（右缘齐平）。
  expect(await paragraph.evaluate((el) => getComputedStyle(el).textAlign)).toBe(
    "justify",
  );

  await page.keyboard.press("Meta+=");
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("110%");
  expect(
    await page
      .locator(".docx-body")
      .evaluate((el) => getComputedStyle(el).zoom),
  ).toBe("1.1");
  await page.keyboard.press("Meta+0");
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("100%");
  expect(
    await page
      .locator(".docx-body")
      .evaluate((el) => getComputedStyle(el).zoom),
  ).toBe("1");
});

test("docx 大纲：自动展示标题列表并可收起 / 展开", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/sample-fidelity.docx", "");
  await expect(page.getByTestId("docx-outline")).toBeVisible();
  const items = page.getByTestId("docx-outline-item");
  await expect(items.first()).toBeVisible();
  await expect(page.getByTestId("docx-outline")).toContainText(
    "Sample Fidelity Document",
  );
  await page.getByTestId("docx-outline-toggle").click();
  await expect(page.getByTestId("docx-outline")).toHaveCount(0);
  await page.getByTestId("docx-outline-toggle").click();
  await expect(page.getByTestId("docx-outline")).toBeVisible();
});
