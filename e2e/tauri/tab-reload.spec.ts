// #2829 页签「重新加载」：菜单改名 + MD 空转修复 + 脏页签确认。
// 覆盖：菜单文案、干净页签重灌（磁盘变了拉得回）、内容一致也重灌（force 修订号）、
// 脏页签确认弹窗的取消 / 确认两分支。真实 invoke → store → 编辑器同步链路（tauri mock 桥）。
import { test, expect, type Page } from "@playwright/test";

interface StoreTab {
  content: string;
  dirty: boolean;
  contentRevision: number;
}

type StoreLike = {
  getState: () => {
    setScene: (s: string) => void;
    tabs: Record<string, StoreTab>;
  };
};

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setScene: (s: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
}

function tabs(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_store__: StoreLike }
      ).__biaoyue_store__.getState().tabs,
  );
}

async function openSample(page: Page, content: string): Promise<string> {
  await page.evaluate(
    ([c]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        }
      ).__biaoyue_openFile__("/Users/test/reload.md", c, "reload.md");
    },
    [content],
  );
  const all = await tabs(page);
  const id = Object.keys(all)[0];
  await page.locator(`[data-tab-id="${id}"]`).waitFor({ timeout: 10000 });
  return id;
}

async function firstTabId(page: Page): Promise<string> {
  const all = await tabs(page);
  return Object.keys(all)[0];
}

test("菜单项文案为「重新加载」且不含「刷新」", async ({ page }) => {
  await boot(page);
  const id = await openSample(page, "# 旧内容");
  await page.locator(`[data-tab-id="${id}"]`).click({ button: "right" });
  const reloadItem = page.locator('[data-menu-item="reload"]');
  await expect(reloadItem).toHaveText(/重新加载/);
  const labels = await page
    .locator("[data-tab-menu] [data-menu-item]")
    .allTextContents();
  expect(labels.join("|")).not.toContain("刷新");
});

test("干净页签点重新加载：以磁盘新内容重灌视图", async ({ page }) => {
  await boot(page);
  const id = await openSample(page, "# 旧内容");
  await page.evaluate(() => {
    (
      window as unknown as { __biaoyue_disk_contents__: Record<string, string> }
    ).__biaoyue_disk_contents__ = { "/Users/test/reload.md": "# 新磁盘内容" };
  });

  await page.locator(`[data-tab-id="${id}"]`).click({ button: "right" });
  await page.locator('[data-menu-item="reload"]').click();

  await expect
    .poll(async () => (await tabs(page))[id].content, { timeout: 5000 })
    .toContain("新磁盘内容");
  expect((await tabs(page))[id].dirty).toBe(false);
});

test("内容一致也重灌：force 推修订号（同步 effect 真正执行）", async ({
  page,
}) => {
  await boot(page);
  const id = await openSample(page, "# 同样内容");
  const before = (await tabs(page))[id].contentRevision;

  await page.locator(`[data-tab-id="${id}"]`).click({ button: "right" });
  await page.locator('[data-menu-item="reload"]').click();

  await expect
    .poll(async () => (await tabs(page))[id].contentRevision, {
      timeout: 5000,
    })
    .toBeGreaterThan(before);
});

test("脏页签重新加载：取消不改内容，确认后以磁盘为准", async ({ page }) => {
  await boot(page);
  const id = await openSample(page, "# 磁盘版");
  await page.evaluate(() => {
    (
      window as unknown as { __biaoyue_disk_contents__: Record<string, string> }
    ).__biaoyue_disk_contents__ = { "/Users/test/reload.md": "# 磁盘版" };
  });

  // 进入编辑态输入文字制造未保存改动
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit")
    await modeBtn.click();
  const content = page.locator(".cm-content");
  await content.click();
  await page.keyboard.press("Meta+ArrowUp");
  await page.keyboard.type("未保存草稿");
  // 内容同步是防抖的：轮询 store 收到 typed 内容（flush 落库）后再继续
  await expect
    .poll(async () => (await tabs(page))[id].content, { timeout: 5000 })
    .toContain("未保存草稿");
  expect((await tabs(page))[id].dirty).toBe(true);

  // 点重新加载 → 弹确认
  await page.locator(`[data-tab-id="${id}"]`).click({ button: "right" });
  await page.locator('[data-menu-item="reload"]').click();
  const dialog = page.locator('[data-testid="tab-reload-confirm"]');
  await expect(dialog).toBeVisible();

  // 取消：改动保留、内容不变
  await page.locator('[data-testid="tab-reload-cancel"]').click();
  await expect(dialog).not.toBeVisible();
  expect((await tabs(page))[id].content).toContain("未保存草稿");
  expect((await tabs(page))[id].dirty).toBe(true);

  // 再次重新加载 → 确认：以磁盘为准、回到干净态
  await page.locator(`[data-tab-id="${id}"]`).click({ button: "right" });
  await page.locator('[data-menu-item="reload"]').click();
  await page.locator('[data-testid="tab-reload-ok"]').click();
  await expect
    .poll(async () => (await tabs(page))[id].content, { timeout: 5000 })
    .not.toContain("未保存草稿");
  expect((await tabs(page))[id].dirty).toBe(false);
});
