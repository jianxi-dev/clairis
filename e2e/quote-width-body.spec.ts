import { test, expect, type Page } from "@playwright/test";

/**
 * editor-feedback-1219 / 4.1（对账 #8）：
 * 引用块默认宽度与正文文字列一致（编辑态 .cm-quote-container / 预览态 blockquote）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `# 标题

这是一段正文文本，用来测量正文文字列宽度。

> 引用第一行
> 引用第二行

尾段正文。
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  content: string,
  path: string,
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(
        args.path,
        args.content,
        args.path.split("/").pop(),
      );
    },
    { path, content },
  );
}

async function setMode(page: Page, mode: "edit" | "preview"): Promise<void> {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (mode: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m);
  }, mode);
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

async function editQuoteWidth(page: Page) {
  return page.evaluate(() => {
    const q = document.querySelector<HTMLElement>(
      ".cm-editor .cm-quote-container",
    )!;
    const body = Array.from(
      document.querySelectorAll<HTMLElement>(".cm-editor .cm-line"),
    ).find((el) => (el.textContent ?? "").includes("这是一段正文文本"))!;
    const qr = q.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    return {
      qLeft: qr.left,
      qRight: qr.right,
      qW: qr.width,
      bLeft: br.left,
      bRight: br.right,
      bW: br.width,
    };
  });
}

async function previewQuoteWidth(page: Page) {
  return page.evaluate(() => {
    const q = document.querySelector<HTMLElement>(
      ".preview-content blockquote",
    )!;
    const body = Array.from(
      document.querySelectorAll<HTMLElement>(".preview-content p"),
    ).find((el) => (el.textContent ?? "").includes("这是一段正文文本"))!;
    const qr = q.getBoundingClientRect();
    const br = body.getBoundingClientRect();
    return {
      qLeft: qr.left,
      qRight: qr.right,
      qW: qr.width,
      bLeft: br.left,
      bRight: br.right,
      bW: br.width,
    };
  });
}

test("编辑态与预览态引用块默认宽度与正文同宽且左右缘对齐", async ({ page }) => {
  await openDoc(page, DOC, "/Users/test/quote-width.md");
  await setMode(page, "edit");
  const edit = await editQuoteWidth(page);
  expect(Math.abs(edit.qW - edit.bW)).toBeLessThanOrEqual(2);
  expect(Math.abs(edit.qLeft - edit.bLeft)).toBeLessThanOrEqual(2);
  expect(Math.abs(edit.qRight - edit.bRight)).toBeLessThanOrEqual(2);

  await setMode(page, "preview");
  const prev = await previewQuoteWidth(page);
  expect(Math.abs(prev.qW - prev.bW)).toBeLessThanOrEqual(2);
  expect(Math.abs(prev.qLeft - prev.bLeft)).toBeLessThanOrEqual(2);
  expect(Math.abs(prev.qRight - prev.bRight)).toBeLessThanOrEqual(2);
});
