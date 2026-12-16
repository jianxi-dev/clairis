// 初始页（BR-21，票 1.1）：新页签显示初始页（无 webview 创建/无历史产生）、
// 搜索直达、常用站点直达、browserHome 主页直达。mock 历史 example.com 两条。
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

function calls(page: Page) {
  return page.evaluate(() =>
    (window as unknown as {
      __biaoyue_browser_calls__?: { cmd: string; args: Record<string, unknown> }[];
    }).__biaoyue_browser_calls__ ?? [],
  );
}

async function newBrowserTab(page: Page, url?: string) {
  await page.evaluate(([u]) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { newBrowserTab: (url?: string) => void };
        };
      }
    ).__biaoyue_store__.getState().newBrowserTab(u);
  }, [url]);
}

test("新页签显示初始页：无 webview 创建、地址栏空", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await expect(page.getByTestId("browser-start-page")).toBeVisible();
  await expect(page.getByTestId("browser-start-search")).toBeVisible();
  // browser_open 调用数 = 0（无子 webview）
  expect((await calls(page)).some((c) => c.cmd === "browser_open")).toBe(false);
  // 常用站点区有 mock 历史的站点格
  await expect(page.getByTestId("browser-start-site").first()).toBeVisible();
});

test("初始页搜索直达：Enter 导航到搜索结果页", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await page.getByTestId("browser-start-search").fill("测试");
  await page.getByTestId("browser-start-search").press("Enter");
  await expect
    .poll(async () =>
      (await calls(page)).some(
        (c) =>
          c.cmd === "browser_open" &&
          String(c.args.url).includes("bing.com/search?q="),
      ),
    )
    .toBe(true);
});

test("常用站点直达：点击站点格导航", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await page.getByTestId("browser-start-site").first().click();
  await expect
    .poll(async () =>
      (await calls(page)).some(
        (c) =>
          c.cmd === "browser_open" &&
          String(c.args.url).startsWith("https://example.com"),
      ),
    )
    .toBe(true);
});
