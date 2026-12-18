import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 右侧 Agent 边栏（agent-citations-suggestions 2.1 / design-system §7.9）真实浏览器用例。
 *
 * 走 e2e/mocks/tauri-mock.js 模拟 Tauri IPC，用 `window.__biaoyue_store__` 桥
 * 驱动状态。⌘ 用 Control 代替（App 判定 metaKey || ctrlKey）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/179");

mkdirSync(ART, { recursive: true });

const PRESET_IDS = [
  "theme-groups",
  "pinned-recent-only",
  "pinned-scale",
  "grid-list",
  "grid-group-type",
  "unread-filter",
];

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(page: Page, p: string): Promise<void> {
  await page.evaluate((file) => {
    const w = window as unknown as {
      __biaoyue_openFile__: (
        path: string,
        content: string,
        title: string,
      ) => void;
    };
    w.__biaoyue_openFile__(file, `# ${file.split("/").pop()}\n\n内容。`, "doc");
  }, p);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { scene: string } };
            }
          ).__biaoyue_store__.getState().scene,
      ),
    )
    .toBe("workspace");
}

function specOf(page: Page): Promise<Record<string, unknown>> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { viewSpec: Record<string, unknown> };
          };
        }
      ).__biaoyue_store__.getState().viewSpec as Record<string, unknown>,
  );
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

async function openSidebar(page: Page): Promise<void> {
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
}

test("旧 AI 形态全部移除；右图标唯一且默认 360px", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/ai/a.md");

  await expect(page.locator("[data-ai-bubble]")).toHaveCount(0);
  await expect(page.locator("[data-ai-docked]")).toHaveCount(0);
  await expect(page.locator("[data-ai-entry]")).toHaveCount(0);
  await expect(
    page.locator('[data-testid="pane-toggle-right"]'),
  ).toHaveCount(1);

  await openSidebar(page);

  const sidebar = page.locator("[data-agent-sidebar]");
  await expect(sidebar).toBeVisible();
  await expect(page.locator("[data-ai-input]")).toBeVisible();
  const box = await sidebar.boundingBox();
  if (!box) throw new Error("边栏不可测量");
  expect(Math.round(box.width)).toBe(360);
  await shot(page, "01-sidebar-default");
});

test("发消息后收起再展开，历史保留（会话不丢）", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/ai/b.md");
  await openSidebar(page);

  await page.locator("[data-ai-input]").fill("换成深色主题");
  await page.locator("[data-ai-send]").click();
  await expect(page.locator("[data-ai-confirm-card]")).toBeVisible();
  await page.locator("[data-ai-confirm-ok]").click();
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBeGreaterThanOrEqual(2);
  const before = await page.locator("[data-ai-message]").count();

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-agent-sidebar]")).toHaveCount(0);

  await page.keyboard.press("Control+Shift+A");
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBe(before);
  await expect(page.locator("[data-ai-overlay]")).toHaveCount(0);
  await shot(page, "02-sidebar-history-retained");
});

test("预设菜单恰好 6 条、固定顺序", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/ai/c.md");
  await openSidebar(page);

  await page.locator("[data-ai-presets-button]").click();
  const items = page.locator("[data-ai-preset]");
  await expect(items).toHaveCount(6);
  const ids = await items.evaluateAll((els) =>
    els.map((e) => e.getAttribute("data-ai-preset")),
  );
  expect(ids).toEqual(PRESET_IDS);
  const labels = (await items.allInnerTexts()).map((t) => t.trim());
  expect(labels).toEqual([
    "按主题分组",
    "只留收藏和最近",
    "收藏段放大",
    "网格改列表",
    "网格按类型分组",
    "加未读筛选",
  ]);
  await shot(page, "03-presets-menu");
});

test("首弹人话确认卡；同类第二次静默 + 撤销条 3s 淡出 hover 重现，撤销后规格相等", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/tmp/ai/d.md");
  await openSidebar(page);

  const before = await specOf(page);

  await page.locator("[data-ai-presets-button]").click();
  await page.locator('[data-ai-preset="grid-list"]').click();
  const card = page.locator("[data-ai-confirm-card]");
  await expect(card).toBeVisible();
  await expect(card).toContainText("网格视图改为列表");
  await shot(page, "04-confirm-card");
  await page.locator("[data-ai-confirm-ok]").click();
  await expect.poll(() => specOf(page)).toMatchObject({ gridMode: "list" });
  const mid = await specOf(page);

  await page.locator("[data-ai-presets-button]").click();
  await page.locator('[data-ai-preset="unread-filter"]').click();
  await expect(page.locator("[data-ai-confirm-card]")).toHaveCount(0);
  await expect.poll(() => specOf(page)).toMatchObject({ unreadOnly: true });

  const bar = page.locator("[data-undo-bar]");
  await expect(bar).toBeVisible();
  await expect
    .poll(() => bar.evaluate((el) => getComputedStyle(el).opacity))
    .toBe("1");
  await shot(page, "05-undo-bar");

  await expect
    .poll(() => bar.evaluate((el) => getComputedStyle(el).opacity), {
      timeout: 6000,
    })
    .toBe("0");
  await page.locator("[data-undo-hover-zone]").hover();
  await expect
    .poll(() => bar.evaluate((el) => getComputedStyle(el).opacity))
    .toBe("1");

  await page.locator("[data-undo-button]").click();
  await expect.poll(() => specOf(page)).toEqual(mid);
  expect(mid).not.toEqual(before);
});

test("Esc 关闭确认卡且视图规格不变（无半写状态）", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/ai/e.md");
  await openSidebar(page);

  const before = await specOf(page);
  await page.locator("[data-ai-presets-button]").click();
  await page.locator('[data-ai-preset="grid-list"]').click();
  await expect(page.locator("[data-ai-confirm-card]")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-ai-confirm-card]")).toHaveCount(0);
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  expect(await specOf(page)).toEqual(before);
  await shot(page, "06-esc-cancelled");
});

test("⌘K 浮层内 Esc 只取消确认卡，再按一次才关浮层（#1686）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/tmp/ai/h.md");

  await page.keyboard.press("Control+k");
  await expect(page.locator("[data-ai-overlay]")).toBeVisible();

  const before = await specOf(page);
  await page.locator("[data-ai-input]").fill("换成深色主题");
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-ai-confirm-card]")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-ai-confirm-card]")).toHaveCount(0);
  await expect(page.locator("[data-ai-overlay]")).toHaveCount(1);
  expect(await specOf(page)).toEqual(before);

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-ai-overlay]")).toHaveCount(0);
});

test("⌘⇧A 切换右侧 Agent 边栏开合", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/ai/f.md");

  await page.keyboard.press("Control+Shift+A");
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();

  await page.keyboard.press("Control+Shift+A");
  await expect(page.locator("[data-agent-sidebar]")).toHaveCount(0);
  await shot(page, "08-toggle-sidebar");
});

test("快照面板最多 10 份，恢复后配置还原", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/ai/g.md");
  await openSidebar(page);

  await page.locator("[data-ai-presets-button]").click();
  await page.locator('[data-ai-preset="grid-list"]').click();
  await page.locator("[data-ai-confirm-ok]").click();
  await expect.poll(() => specOf(page)).toMatchObject({ gridMode: "list" });

  for (const id of [
    "unread-filter",
    "grid-group-type",
    "theme-groups",
    "pinned-scale",
    "pinned-recent-only",
  ]) {
    await page.locator("[data-ai-presets-button]").click();
    await page.locator(`[data-ai-preset="${id}"]`).click();
  }
  const changed = await specOf(page);

  await page.locator("[data-ai-history-button]").click();
  const panel = page.locator("[data-snapshot-panel]");
  await expect(panel).toBeVisible();
  await expect.poll(() => panel.locator("li").count()).toBeGreaterThan(0);
  expect(await panel.locator("li").count()).toBeLessThanOrEqual(10);
  await shot(page, "07-snapshot-panel");

  await panel.locator("li").first().getByRole("button").click();
  await expect.poll(() => specOf(page)).not.toEqual(changed);
});
