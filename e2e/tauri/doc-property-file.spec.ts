import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1420"}`;

const DOC = `---
title: 文件属性
attachments: []
---

# 正文

文件和媒体字段单击弹系统文件框。
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "文件属性.md");
    },
    { path: "/Users/test/文件属性.md", content: DOC },
  );
}

async function setMode(page: Page, mode: "preview" | "edit" | "source") {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m as "preview" | "edit" | "source");
  }, mode);
}

/** 读当前页签内容，供 YAML 断言。 */
async function docContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => Record<string, { content?: string }>;
        };
      }
    ).__biaoyue_store__.getState();
    const tabs = store.tabs as Record<string, { content?: string }>;
    const tab = Object.values(tabs).find((t) => t.content?.includes("attachments"));
    return tab?.content ?? "";
  });
}

async function setFileType(page: Page) {
  const row = page.locator('[data-key="attachments"]');
  await row.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="file"]')
    .click();
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
  await setFileType(page);
});

test("文件和媒体：单击值区弹框，选中两个文件写回字符串数组", async ({
  page,
}) => {
  const row = page.locator('[data-key="attachments"]');
  await expect(row.locator('[data-testid="dpb-file-empty"]')).toBeVisible();

  await row.locator('[data-testid="dpb-file-empty"]').click();
  const calls = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_dialog_calls__?: unknown[] })
        .__biaoyue_dialog_calls__ ?? [],
  );
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({ multiple: true, directory: false });

  await page.evaluate(
    (paths) => {
      (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
        paths;
    },
    ["/Users/test/a.pdf", "/Users/test/b.png"],
  );
  await row.locator('[data-testid="dpb-file-empty"]').click();

  await expect(row.locator('[data-testid="dpb-file-chip"]')).toHaveCount(2);
  const content = await docContent(page);
  expect(content).toContain("- a.pdf");
  expect(content).toContain("- b.png");
});

test("取消选择：字段值不变，残留为 0", async ({ page }) => {
  const row = page.locator('[data-key="attachments"]');
  await page.evaluate(() => {
    (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ = null;
  });
  await row.locator('[data-testid="dpb-file-empty"]').click();

  const calls = await page.evaluate(
    () =>
      (window as unknown as { __biaoyue_dialog_calls__?: unknown[] })
        .__biaoyue_dialog_calls__?.length ?? 0,
  );
  expect(calls).toBe(1);
  await expect(row.locator('[data-testid="dpb-file-chip"]')).toHaveCount(0);
  expect(await docContent(page)).toContain("attachments: []");
});

test("移除一个文件后写回剩余数组", async ({ page }) => {
  const row = page.locator('[data-key="attachments"]');
  await page.evaluate(
    (paths) => {
      (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
        paths;
    },
    ["/Users/test/a.pdf", "/Users/test/b.png"],
  );
  await row.locator('[data-testid="dpb-file-empty"]').click();
  await expect(row.locator('[data-testid="dpb-file-chip"]')).toHaveCount(2);

  await row.locator('[data-testid="dpb-file-chip"]').first().hover();
  await row.locator('[data-testid="dpb-file-chip-x"]').first().click();
  await expect(row.locator('[data-testid="dpb-file-chip"]')).toHaveCount(1);
  const content = await docContent(page);
  expect(content).toContain("- b.png");
  expect(content).not.toContain("- a.pdf");
});

test("点击 chip 打开文件（invoke open_file_direct）", async ({ page }) => {
  const row = page.locator('[data-key="attachments"]');
  await page.evaluate(
    (paths) => {
      (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
        paths;
    },
    ["/Users/test/a.pdf"],
  );
  await row.locator('[data-testid="dpb-file-empty"]').click();
  await expect(row.locator('[data-testid="dpb-file-chip"]')).toHaveCount(1);

  const tabCount = () =>
    page.evaluate(
      () =>
        Object.keys(
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { tabs: unknown } };
            }
          ).__biaoyue_store__.getState().tabs,
        ).length,
    );
  const before = await tabCount();
  await row.locator('[data-testid="dpb-file-chip"]').first().click();
  await expect.poll(tabCount, { timeout: 5000 }).toBeGreaterThan(before);
});

test("预览态渲染只读 chip：无移除、无添加区", async ({ page }) => {
  const row = page.locator('[data-key="attachments"]');
  await page.evaluate(
    (paths) => {
      (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
        paths;
    },
    ["/Users/test/a.pdf"],
  );
  await row.locator('[data-testid="dpb-file-empty"]').click();
  await expect(row.locator('[data-testid="dpb-file-chip"]')).toHaveCount(1);

  await setMode(page, "preview");
  const previewRow = page.locator('[data-key="attachments"]');
  await expect(previewRow.locator('[data-testid="dpb-file-chip"]')).toHaveCount(
    1,
  );
  await expect(
    previewRow.locator('[data-testid="dpb-file-chip-x"]'),
  ).toHaveCount(0);
  await expect(
    previewRow.locator('[data-testid="dpb-file-empty"]'),
  ).toHaveCount(0);
});
