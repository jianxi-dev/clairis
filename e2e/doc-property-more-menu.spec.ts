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

test("「…」悬停展开二级菜单，四项顺序固定", async ({ page }) => {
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
    "dpb-menu-select-all",
  ]);
  await expect(menu).not.toContainText("反选");
});

test("菜单「全选」选中 title 与全部字段，重复点击仍全选（不反选）", async ({
  page,
}) => {
  await openDoc(
    page,
    `---\ntitle: 全选文档\ntags:\n  - 甲\nnote: 备注\n---\n\n# 正文\n`,
  );
  await page.evaluate(
    (content) => {
      const store = (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              tabs: Record<string, { content?: string }>;
              activeTabId: string | null;
              updateTabContent: (id: string, c: string) => void;
            };
          };
        }
      ).__biaoyue_store__.getState();
      const id = store.activeTabId ?? Object.keys(store.tabs)[0];
      store.updateTabContent(id, content);
    },
    `---\ntitle: 全选文档\ntags:\n  - 甲\nnote: 备注\n---\n\n# 正文\n`,
  );
  await expect(panel(page).locator('[data-key="note"]')).toBeVisible();
  await expect(panel(page).locator('[data-key="tags"]')).toBeVisible();
  await expect(panel(page).locator('[data-key="title"]')).toBeVisible();
  const b = panel(page);
  await expect(b.locator('[data-testid="dpb-select-all"]')).toHaveCount(0);

  await b.locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-select-all"]').click();

  await expect(b.locator('[data-key="title"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="tags"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="note"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 3 项",
  );

  await b.locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-select-all"]').click();
  await expect(b.locator('[data-key="title"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-key="note"].dpb-row-selected')).toHaveCount(1);
  await expect(b.locator('[data-testid="dpb-ops-count"]')).toHaveText(
    "已选 3 项",
  );
});

test("菜单项「添加字段」打开字段选择区", async ({ page }) => {
  await panel(page).locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-add-field"]').click();

  await expect(
    page.locator('[data-testid="dpb-field-palette"]'),
  ).toBeVisible();
  await expect(page.locator('[data-testid="dpb-more-menu"]')).toHaveCount(0);
});

test("悬停「从模版复制」展开模板子菜单，点击后套用", async ({ page }) => {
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

test("指针从「…」滑入「添加字段」途中菜单不消失（#2725）", async ({ page }) => {
  const more = panel(page).locator('[data-testid="dpb-more"]');
  const menu = page.locator('[data-testid="dpb-more-menu"]');
  const row = page.locator('[data-testid="dpb-menu-add-field"]');

  await more.hover();
  await expect(menu).toBeVisible();

  // 真实鼠标轨迹：从按钮中心分步下移，穿过按钮与菜单间的缝隙，落入首行。
  // boundingBox 与 mouse.move 同为视口坐标；页面滚动时先归位，避免坐标越界。
  await page.evaluate(() => window.scrollTo(0, 0));
  const mb = (await more.boundingBox())!;
  const rb = (await row.boundingBox())!;
  const x = mb.x + mb.width / 2;
  await page.mouse.move(x, mb.y + mb.height / 2);
  await page.mouse.move(x, mb.y + mb.height + 2, { steps: 2 });
  await page.mouse.move(x, (mb.y + mb.height + rb.y) / 2, { steps: 3 });
  await expect(menu).toBeVisible();
  await page.mouse.move(x, rb.y + rb.height / 2, { steps: 3 });

  // 途中与到位后菜单均可见，且点击生效。
  await expect(menu).toBeVisible();
  await row.click();
  await expect(page.locator('[data-testid="dpb-field-palette"]')).toBeVisible();
  await expect(menu).toHaveCount(0);
});

test("「…」菜单水平中心对齐按钮图标中心（#2744 / 规范 A-9.1）", async ({
  page,
}) => {
  const more = panel(page).locator('[data-testid="dpb-more"]');
  await more.hover();
  const menu = page.locator('[data-testid="dpb-more-menu"]');
  await expect(menu).toBeVisible();

  const [mb, kb] = await Promise.all([
    more.boundingBox(),
    menu.boundingBox(),
  ]);
  expect(mb).not.toBeNull();
  expect(kb).not.toBeNull();
  const iconCentre = mb!.x + mb!.width / 2;
  const menuCentre = kb!.x + kb!.width / 2;
  // 规范：弹窗中心与图标中心水平偏差不超过 2px。
  expect(Math.abs(menuCentre - iconCentre)).toBeLessThanOrEqual(2);
  // 完整可见：不越出视口。
  expect(kb!.x).toBeGreaterThanOrEqual(0);
  expect(kb!.x + kb!.width).toBeLessThanOrEqual(
    page.viewportSize()?.width ?? Infinity,
  );
});
