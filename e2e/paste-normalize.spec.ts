import { test, expect, type Page } from "@playwright/test";
import { switchPaneToEdit } from "./helpers/pane-mode";

/**
 * editor-feedback-1219 / 7.1（对账 #11）：
 * 跨格式粘贴按目标文档格式规范化，不卡住、不外露原始格式符号。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(page: Page, path: string, content: string) {
  await page.evaluate(
    (args) => {
      (window as any).__biaoyue_openFile__(
        args.path,
        args.content,
        args.path.split("/").pop(),
      );
    },
    { path, content },
  );
}

function readContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const s = (window as any).__biaoyue_store__.getState();
    return s.tabs[s.activeTabId]?.content ?? "";
  });
}

async function dispatchPaste(
  locator: ReturnType<Page["locator"]>,
  html: string,
  plain: string,
): Promise<void> {
  await locator.evaluate(
    (el, args) => {
      const dt = new DataTransfer();
      if (args.html) dt.setData("text/html", args.html);
      if (args.plain) dt.setData("text/plain", args.plain);
      const ev = new ClipboardEvent("paste", {
        clipboardData: dt,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(ev);
    },
    { html, plain },
  );
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("MD 编辑态粘贴富文本转合法 Markdown，不出现原始标签", async ({ page }) => {
  await openFile(page, "/Users/test/paste-md.md", "# 正文\n\n");
  await switchPaneToEdit(page);
  const content = page.locator(".cm-content").first();
  await expect(content).toBeVisible();
  await content.click();
  await page.keyboard.press("Control+End");
  await dispatchPaste(content, "<b>粗</b><p>段</p>", "粗 段");
  await expect.poll(() => readContent(page)).toContain("**粗**");
  const src = await readContent(page);
  expect(src).toContain("段");
  expect(src).not.toContain("<b>");
  expect(src).not.toContain("<p>");
  const visible = await content.innerText();
  expect(visible).toContain("粗");
  expect(visible).not.toContain("<b>");

  // 空剪贴板：文档零变化
  const before = await readContent(page);
  await dispatchPaste(content, "", "");
  await page.waitForTimeout(100);
  expect(await readContent(page)).toBe(before);
});

test("表格单元格粘贴富文本只保留纯文本，不含标签", async ({ page }) => {
  await openFile(
    page,
    "/Users/test/paste-table.md",
    "| A | B |\n| --- | --- |\n| 1 | 2 |\n",
  );
  await switchPaneToEdit(page);
  const cell = page.locator('td[data-row="0"][data-col="0"]').first();
  await cell.click();
  const input = page.locator('[data-testid="cm-table-cell-input"]').first();
  await expect(input).toBeAttached();
  await dispatchPaste(
    input,
    '<span style="color:red"><b>粗</b></span>',
    "粗体",
  );
  // 规范化粘贴后单元格内容提交为纯文本（无 <b>/<span> 标签或样式）。
  await expect.poll(() => readContent(page)).toContain("粗体");
  const src = await readContent(page);
  expect(src).not.toContain("<b>");
  expect(src).not.toContain("color:red");
  const cellHtml = await cell.innerHTML();
  expect(cellHtml).not.toContain("<b>");
  expect(cellHtml).not.toContain("<span");
});

test("HTML 可视化编辑粘贴剥 script/on* 属性", async ({ page }) => {
  const doc =
    "<!DOCTYPE html><html><head><style>p{padding:20px}</style></head><body><p>第一段</p></body></html>";
  await page.evaluate((content) => {
    (window as any).__biaoyue_openFile__(
      "/tmp/paste/doc.html",
      content,
      "doc.html",
    );
    (window as any).__biaoyue_store__.getState().setEditorMode("edit");
  }, doc);
  const iframe = page.locator('[data-testid="html-visual-editor"]');
  await expect(iframe).toHaveCount(1);
  const frame = page.frameLocator('[data-testid="html-visual-editor"]');
  const p = frame.locator('[data-cm-node-id="p:0"]');
  await p.waitFor({ timeout: 10000 });
  await p.dblclick();
  await expect(p).toHaveAttribute("contenteditable", "true");
  await dispatchPaste(
    p,
    '<b onclick="x()">粗</b><script>alert(1)</script>',
    "粗",
  );
  const html = await p.innerHTML();
  expect(html).toContain("粗");
  expect(html).not.toContain("script");
  expect(html).not.toContain("onclick");
  await expect(iframe).toHaveCount(1);
});
