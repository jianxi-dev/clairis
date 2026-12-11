import { test, expect, type Page } from "@playwright/test";

/**
 * #2370：标注 / 分栏内容区的引用行（`block-dom.ts` 的 `QUOTE_CLASS`）补 2px
 * 左竖线，与正文引用卡片（`.cm-quote-container`）同配方。
 *
 * 只断言用户可见的计算样式：标注内 `> 引用` 行左竖线 2px；正文普通引用卡片
 * 左竖线同为 2px（对照，确认二者一致）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

async function openDoc(page: Page, path: string, content: string) {
  await page.evaluate(
    ({ p, c }) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        p,
        c,
        p.split("/").pop(),
      );
    },
    { p: path, c: content },
  );
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit")
    await modeBtn.click();
  const editor = page.locator(".cm-content");
  await editor.waitFor({ state: "visible", timeout: 10000 });
  await editor.click();
  await page.keyboard.press("Control+End");
  return editor;
}

test("标注内引用行左竖线 2px，与正文引用卡片一致", async ({ page }) => {
  const source = [
    "> [!NOTE] 标题",
    "> 正文一行",
    "> > 引用一行",
    "",
    "普通段落",
    "",
    "> 正文引用",
  ].join("\n");
  await openDoc(page, "/tmp/callout-quote-border-2370.md", source);

  // 标注内容区里的引用行（QUOTE_CLASS 路径）。
  const calloutQuote = page.locator(".cm-callout-content .cm-quote").first();
  await expect(calloutQuote).toBeVisible();
  await expect(calloutQuote).toHaveText("引用一行");
  await expect
    .poll(async () =>
      calloutQuote.evaluate(
        (el) => getComputedStyle(el).borderInlineStartWidth,
      ),
    )
    .toBe("2px");

  // 正文普通引用卡片（对照）：同为 2px。
  const bodyQuote = page.locator(".cm-quote-container").first();
  await expect(bodyQuote).toBeVisible();
  await expect
    .poll(async () =>
      bodyQuote.evaluate(
        (el) => getComputedStyle(el).borderInlineStartWidth,
      ),
    )
    .toBe("2px");
});
