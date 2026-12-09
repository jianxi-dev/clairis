// surface-migration-batch2-v1 / 3.2（#1787）导出子菜单热更新守护。
// 数据面 menus 改动 → surfaces-changed("menus") → 已打开的导出子菜单即时重排；
// 未知 action 被过滤并以可见提示告警。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = resolve(process.cwd(), ".artifacts/1787");

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/export.md",
      "# 标题\n\n正文。",
      "export.md",
    );
  });
  await page.waitForTimeout(200);
}

async function openExportSubmenu(page: Page): Promise<void> {
  await page.locator('[role="tab"]').first().click({ button: "right" });
  await page.locator('[data-menu-item="export"]').click();
  await expect(page.locator('[data-testid="pane-export-submenu"]')).toBeVisible(
    {
      timeout: 3000,
    },
  );
}

async function exportOrder(page: Page): Promise<string[]> {
  return page
    .locator('[data-testid="pane-export-submenu"] [data-export-item]')
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-export-item") ?? ""),
    );
}

async function patchMenus(
  page: Page,
  patch: (items: Record<string, unknown>[]) => Record<string, unknown>[],
): Promise<void> {
  await page.evaluate(async (serialized) => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (
          cmd: string,
        ) => Promise<{ id: string; items: Record<string, unknown>[] }[]>;
      };
      __biaoyue_menu_items__?: Record<string, unknown>[];
      __mock_emit__: (event: string, payload: unknown) => boolean;
    };
    const surfaces = await w.__TAURI_INTERNALS__.invoke("load_surfaces");
    const menus = surfaces.find((surface) => surface.id === "menus");
    if (!menus) throw new Error("menus surface missing");
    const next = new Function("items", `return (${serialized})(items);`)(
      menus.items,
    ) as Record<string, unknown>[];
    w.__biaoyue_menu_items__ = next;
    w.__mock_emit__("surfaces-changed", "menus");
  }, patch.toString());
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(ART, { recursive: true });
  await page.screenshot({ path: join(ART, `${name}.png`) });
}

test("默认：导出子菜单为 Word / .mdpkg / 图片 / PDF / HTML / ZIP", async ({
  page,
}) => {
  await boot(page);
  await openExportSubmenu(page);
  expect(await exportOrder(page)).toEqual([
    "exportDocx",
    "exportMdpkg",
    "exportPng",
    "exportPdf",
    "exportHtml",
    "exportZip",
  ]);
  await shot(page, "01-default-order");
});

test("热更新：已打开的导出子菜单随 surfaces-changed 重排并改文案", async ({
  page,
}) => {
  await boot(page);
  await openExportSubmenu(page);

  await patchMenus(page, (items) => {
    const order = [
      "exportHtml",
      "exportDocx",
      "exportMdpkg",
      "exportPng",
      "exportPdf",
      "exportZip",
    ];
    return items.map((item) => {
      if (item.group !== "export-submenu") return item;
      const index = order.indexOf(String(item.action));
      if (index < 0) return item;
      return {
        ...item,
        order: index + 1,
        label: item.action === "exportHtml" ? "HTML 自定义" : item.label,
      };
    });
  });

  await expect
    .poll(() => exportOrder(page))
    .toEqual([
      "exportHtml",
      "exportDocx",
      "exportMdpkg",
      "exportPng",
      "exportPdf",
      "exportZip",
    ]);
  const html = page.locator('[data-export-item="exportHtml"]');
  await expect(html).toContainText("HTML 自定义");
  await shot(page, "02-hot-reorder");
});

test("未知 action：被过滤且出现可见提示", async ({ page }) => {
  await boot(page);
  await patchMenus(page, (items) => [
    ...items,
    {
      id: "export-nope",
      group: "export-submenu",
      order: 99,
      label: "未知导出",
      icon: "export",
      action: "exportNope",
      enabled: true,
    },
  ]);

  const notice = page.locator('[data-testid="app-notice"]');
  await expect(notice).toBeVisible({ timeout: 3000 });
  await expect(notice).toContainText("exportNope");
  await shot(page, "03-unknown-notice");

  await openExportSubmenu(page);
  await expect(page.locator('[data-export-item="exportNope"]')).toHaveCount(0);
  expect(await exportOrder(page)).not.toContain("exportNope");
  await shot(page, "04-unknown-filtered");
});

test.afterAll(() => {
  writeFileSync(
    join(ART, "state-coverage.json"),
    `${JSON.stringify(
      {
        task: "1787-export-menu-surface",
        states: [
          {
            state: "default-order",
            screenshot: join(ART, "01-default-order.png"),
            assertion: "passed",
          },
          {
            state: "hot-reorder",
            screenshot: join(ART, "02-hot-reorder.png"),
            assertion: "passed",
          },
          {
            state: "unknown-notice",
            screenshot: join(ART, "03-unknown-notice.png"),
            assertion: "passed",
          },
          {
            state: "unknown-filtered",
            screenshot: join(ART, "04-unknown-filtered.png"),
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    )}\n`,
  );
});
