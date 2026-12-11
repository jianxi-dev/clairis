// 全局历史对话框（BR-8，browser-history-session 票 2）：⌘Y 开合、
// 列表渲染、点击在新建浏览器页签打开、删除单条。真机持久化由 Rust 落盘，此处守护前端链路。
import { test, expect, type Page } from "@playwright/test";

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
      }
    ).__biaoyue_store__.getState().setScene("workspace");
  });
}

async function openHistory(page: Page) {
  await page.evaluate(() => {
    // 直接按 ⌘Y 走 App 全局键位派发（守卫 appDispatch → 命令 → 对话框全链路）
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "y",
        metaKey: true,
        altKey: false,
        ctrlKey: false,
        shiftKey: false,
        bubbles: true,
      }),
    );
  });
  await page.waitForSelector('[data-testid="browser-history"]', { timeout: 5000 });
}

test("⌘Y 打开全局历史并列出 mock 记录", async ({ page }) => {
  await boot(page);
  await openHistory(page);
  await expect(page.getByTestId("browser-history")).toBeVisible();
  const rows = page.getByTestId("browser-history-row");
  await expect(rows).toHaveCount(2);
  // 最新在前
  await expect(rows.first()).toContainText("example.com/b");
  // 搜索过滤
  await page.getByTestId("browser-history-input").fill("A 页");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("A 页");
});

test("点击历史行在新建浏览器页签打开", async ({ page }) => {
  await boot(page);
  await openHistory(page);
  await page.getByTestId("browser-history-row").first().click();
  await expect(page.getByTestId("browser-history")).not.toBeVisible();
  await page.waitForSelector('[data-testid="browser-toolbar"]');
  const activePath = await page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { activeTabId: string; tabs: Record<string, { path?: string; fileKind?: string }> };
        };
      }
    ).__biaoyue_store__.getState();
    const tab = store.tabs[store.activeTabId];
    return { path: tab?.path ?? "", kind: tab?.fileKind ?? "" };
  });
  expect(activePath.kind).toBe("browser");
  expect(activePath.path).toBe("https://example.com/b");
});

test("删除单条后列表更新", async ({ page }) => {
  await boot(page);
  await openHistory(page);
  const rows = page.getByTestId("browser-history-row");
  await expect(rows).toHaveCount(2);
  await rows.first().hover();
  await rows.first().getByTestId("browser-history-remove").click();
  await expect(rows).toHaveCount(1);
});
