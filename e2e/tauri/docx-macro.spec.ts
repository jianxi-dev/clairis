import { test, expect } from "@playwright/test";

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

test("打开含宏 .docx 显示可读错误态（拒绝宏执行，不渲染正文）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_docx_macro__ = ["/Users/test/macro.docx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/macro.docx", "");

  const viewer = page.getByTestId("docx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(viewer).toContainText("含宏的 Word 文档已拒绝");
  // 错误态：不渲染受控正文节点
  await expect(page.getByTestId("docx-viewer-content")).toHaveCount(0);
  // 只读：CM6 容器隐藏且未装载内容
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
  await expect(cm.locator(".cm-content")).toHaveText("");
});