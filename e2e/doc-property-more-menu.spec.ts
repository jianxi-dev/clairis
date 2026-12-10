import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `---
title: 当前文档
note: 旧备注
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content = DOC): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "当前文档.md");
    },
    { path: "/Users/test/当前文档.md", content },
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
    const tab = Object.values(tabs).find((t) => t.content?.includes("正文"));
    return tab?.content ?? "";
  });
}

function panel(page: Page) {
  return page.locator('[data-testid="dpb-b"]');
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("「…」悬入展开二级菜单，三项顺序固定", async ({ page }) => {
  const more = panel(page).locator('[data-testid="dpb-more"]');
  await expect(more).toBeVisible();
  await expect(page.locator('[data-testid="dpb-more-menu"]')).toHaveCount(0);

  await more.hover();
  const menu = page.locator('[data-testid="dpb-more-menu"]');
  await expect(menu).toBeVisible();

  const items = await menu
    .locator('[role="menuitem"]')
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
  expect(items).toEqual([
    "dpb-menu-add-field",
    "dpb-menu-copy-from-file",
    "dpb-menu-from-template",
  ]);
});

test("菜单项「添加字段」打开字段选择区", async ({ page }) => {
  await panel(page).locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-add-field"]').click();

  await expect(
    page.locator('[data-testid="dpb-field-palette"]'),
  ).toBeVisible();
  await expect(page.locator('[data-testid="dpb-more-menu"]')).toHaveCount(0);
});

test("悬入「从模版复制」展开模板子菜单，点击后套用", async ({ page }) => {
  await panel(page).locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-from-template"]').hover();

  const submenu = page.locator('[data-testid="dpb-template-menu"]');
  await expect(submenu).toBeVisible();
  await expect(
    submenu.locator('[data-testid="dpb-template-option"]'),
  ).toHaveCount(3);

  await page.locator('[data-name="通用"]').click();
  await expect(
    page.locator('[data-testid="dpb-tpl-status"]'),
  ).toContainText("新增 3 个字段");
  await expect(panel(page).locator('[data-key="category"]')).toHaveCount(1);
});

test("「从文件复制」把所选文件属性合并进当前文档", async ({ page }) => {
  await page.evaluate(
    (content) => {
      (window as unknown as Record<string, unknown>).__tauri_dialog_stub__ =
        "/Users/test/来源.md";
      (
        window as unknown as {
          __biaoyue_copy_source__?: string;
        }
      ).__biaoyue_copy_source__ = content;
    },
    `---\ntitle: 当前文档\nnote: 新备注\nauthor: 张三\n---\n\n# 正文\n`,
  );

  await panel(page).locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-copy-from-file"]').click();

  const content = await docContent(page);
  expect(content).toContain("note: 新备注");
  expect(content).toContain("author: 张三");
  expect(content).not.toContain("旧备注");
});

test("外部点击关闭菜单", async ({ page }) => {
  await panel(page).locator('[data-testid="dpb-more"]').hover();
  await expect(page.locator('[data-testid="dpb-more-menu"]')).toBeVisible();

  await page.mouse.click(4, 4);
  await expect(page.locator('[data-testid="dpb-more-menu"]')).toHaveCount(0);
});
