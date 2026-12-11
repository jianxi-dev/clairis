import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * #2369 / editor-surface-batch22 10.1：页签右键「页签迁移」四向子菜单。
 *
 * 断言：
 *   - 顶层出现「页签迁移」父项，展开含 左/右/上/下 四项且 data-icon 非空；
 *   - 点「左分栏」后页签移到新格，新格在原格左侧（页签在新格右侧）；
 *   - 「复制文件」紧随「复制路径」下方；
 *   - 关闭子菜单后无残留。
 * 截图落 `.artifacts/2369/`。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2369");

test.beforeAll(() => {
  mkdirSync(ART, { recursive: true });
});

async function shot(page: Page, state: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${state}.png`) });
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__("/tmp/2369.md", "# 标题\n\n正文。", "2369.md");
  });
  await expect
    .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
    .toBeGreaterThan(0);
}

/** 顶层可点行（含导出 / 页签迁移父项容器），按文档顺序。 */
function menuRows(page: Page) {
  return page.locator(
    "[data-tab-menu] > button, [data-tab-menu] > [data-export-row], [data-tab-menu] > [data-move-row]",
  );
}

async function openMoveSubmenu(page: Page): Promise<void> {
  await page.locator('[role="tab"]').first().click({ button: "right" });
  await expect(page.locator("[data-tab-menu]")).toHaveCount(1);
  await page.locator('[data-menu-item="moveTabSubmenu"]').click();
  await expect(page.locator('[data-testid="tab-move-submenu"]')).toHaveCount(1);
}

test.describe("页签迁移四向子菜单（#2369 / batch22 10.1）", () => {
  test("顶层含「页签迁移」父项，展开四项且 data-icon 非空", async ({
    page,
  }) => {
    await boot(page);
    await page.locator('[role="tab"]').first().click({ button: "right" });

    const parent = page.locator('[data-menu-item="moveTabSubmenu"]');
    await expect(parent).toHaveCount(1);
    await expect(parent).toHaveText(/页签迁移/);
    expect(await parent.locator("svg").count()).toBe(1);
    await shot(page, "menu-open-parent");

    await parent.click();
    const sub = page.locator('[data-testid="tab-move-submenu"]');
    await expect(sub).toHaveCount(1);

    const items = sub.locator("[data-move-item]");
    await expect(items).toHaveCount(4);
    const labels = await items.evaluateAll((els) =>
      els.map((el) => el.textContent?.trim() ?? ""),
    );
    expect(labels).toEqual(["左分栏", "右分栏", "上分栏", "下分栏"]);

    for (const action of [
      "moveTabLeft",
      "moveTabRight",
      "moveTabUp",
      "moveTabDown",
    ]) {
      const icon = page.locator(`[data-move-item="${action}"] svg`);
      await expect(icon).toHaveCount(1);
      await expect(icon).toHaveAttribute("data-icon", /.+/);
    }
    await shot(page, "submenu-open-4");
  });

  test("点「左分栏」后页签移到新格，新格在原格左侧", async ({ page }) => {
    await boot(page);
    await openMoveSubmenu(page);
    await page.locator('[data-move-item="moveTabLeft"]').click();

    await expect
      .poll(() =>
        page.evaluate(() => {
          const w = window as unknown as {
            __biaoyue_store__: {
              getState(): {
                paneRoot: unknown;
                focusedPaneId: string;
                activeTabId: string | null;
                tabs: Record<string, { path: string }>;
              };
            };
          };
          const st = w.__biaoyue_store__.getState();
          const leafOf = (node: unknown): { type: string; id: string } | null => {
            const n = node as { type: string; id?: string; children?: [unknown, unknown] };
            if (n.type === "leaf") return n as { type: string; id: string };
            return n.children ? (leafOf(n.children[0]) ?? leafOf(n.children[1])) : null;
          };
          const branch = st.paneRoot as {
            type: string;
            dir: string;
            children: [
              { type: string; id: string; tabs: string[] },
              { type: string; id: string; tabs: string[] },
            ];
          };
          if (branch.type !== "node") return null;
          const left = branch.children[0];
          const right = branch.children[1];
          return {
            dir: branch.dir,
            leftHasTab: left.tabs.includes(st.activeTabId ?? ""),
            rightHasTab: right.tabs.includes(st.activeTabId ?? ""),
            focused: st.focusedPaneId,
            leftId: left.id,
            path: st.tabs[st.activeTabId ?? ""]?.path ?? null,
          };
        }),
      )
      .toEqual({
        dir: "row",
        leftHasTab: true,
        rightHasTab: false,
        focused: expect.any(String),
        leftId: expect.any(String),
        path: "/tmp/2369.md",
      });

    // 页签在新格（左），原格（右）不再保留它。
    await expect(page.locator('[role="tab"]')).toHaveCount(1);
    await shot(page, "left-split-moved");
  });

  test("「复制文件」紧随「复制路径」下方", async ({ page }) => {
    await boot(page);
    await page.locator('[role="tab"]').first().click({ button: "right" });

    const rows = menuRows(page);
    const labels = await rows.evaluateAll((els) =>
      els.map((el) => el.textContent?.trim() ?? ""),
    );
    expect(labels.indexOf("复制文件")).toBe(labels.indexOf("复制路径") + 1);

    const yOf = async (action: string) =>
      (await page.locator(`[data-menu-item="${action}"]`).boundingBox())!.y;
    expect(await yOf("copyFile")).toBeGreaterThan(await yOf("copyPath"));
    await shot(page, "copy-file-after-copy-path");
  });

  test("关闭子菜单后无残留", async ({ page }) => {
    await boot(page);
    await openMoveSubmenu(page);
    await expect(page.locator('[data-testid="tab-move-submenu"]')).toHaveCount(1);

    await page.keyboard.press("Escape");
    await expect(page.locator('[data-testid="tab-move-submenu"]')).toHaveCount(0);
    await expect(page.locator("[data-tab-menu]")).toHaveCount(0);
  });
});
