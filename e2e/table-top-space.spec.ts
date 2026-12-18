import { test, expect, type Page } from "@playwright/test";

/**
 * editor-feedback-1219 / 3.1（对账 #7）：
 * 编辑态表格上方不再为插入 pin 预留 28px 空间；表格紧贴上文的正常行距，
 * 插入 pin 仍可悬停命中并点击插入列。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `# 标题

上文段落。

| 列一 | 列二 |
| --- | --- |
| 甲 | 乙 |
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
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (mode: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  });
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("编辑态表格顶部 padding 为 0 且插入 pin 仍可命中", async ({ page }) => {
  await openDoc(page, DOC, "/Users/test/table-top-space.md");
  const wrap = page.locator(".cm-table-wrap").first();
  await expect(wrap).toBeVisible();

  const padTop = await wrap.evaluate((el) => getComputedStyle(el).paddingTop);
  expect(padTop).toBe("0px");

  // 悬停表格：pin 可命中并点亮（wrap data-pe-on）。
  await wrap.hover();
  await expect(wrap).toHaveAttribute("data-pe-on", "1");
  const pins = page.locator('[data-testid="cm-table-pin"][data-type="col"]');
  expect(await pins.count()).toBeGreaterThan(0);

  const before = await page.locator("table.cm-table th").count();
  await pins.first().click();
  const after = await page.locator("table.cm-table th").count();
  expect(after).toBe(before + 1);

  // 指针离开表格：pe-on 清除（pin 不可见）。
  await page.mouse.move(4, 4);
  await expect(wrap).not.toHaveAttribute("data-pe-on", "1");
});
