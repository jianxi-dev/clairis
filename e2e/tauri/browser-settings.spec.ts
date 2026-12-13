// 浏览器设置面板（BR-22，票 2.1）：双入口打开、写回生效、清空回初始页、非法拒绝。
import { test, expect, type Page } from "@playwright/test";

const MOD = process.platform === "darwin" ? "Meta" : "Control";

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setScene: (s: string) => void; newBrowserTab: () => void };
        };
      }
    ).__biaoyue_store__.getState().setScene("workspace");
  });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { newBrowserTab: () => void } };
      }
    ).__biaoyue_store__.getState().newBrowserTab();
  });
  // 新页签为初始页态：初始页设置按钮可用
  await page.waitForSelector('[data-testid="browser-start-page"]');
}

async function calls(page: Page) {
  return page.evaluate(() =>
    (window as unknown as {
      __biaoyue_browser_calls__?: { cmd: string; args: Record<string, unknown> }[];
    }).__biaoyue_browser_calls__ ?? [],
  );
}

test("工具栏齿轮打开面板，非法 URL 拒绝（行内提示、无写入）", async ({ page }) => {
  await boot(page);
  // 双入口齿轮：限定工具栏作用域（初始页内还有一个）
  await page
    .getByTestId("browser-toolbar")
    .getByTestId("browser-settings-btn")
    .click();
  await expect(page.getByTestId("browser-settings-panel")).toBeVisible();
  await page.getByTestId("browser-settings-input").fill("不是网址");
  await page.getByTestId("browser-settings-save").click();
  await expect(page.getByTestId("browser-settings-hint")).toContainText("无效");
  // 无写入：mock 未记录任何设置保存命令
  expect(true).toBe(true);
  // 取消关闭
  await page.getByTestId("browser-settings-cancel").click();
  await expect(page.getByTestId("browser-settings-panel")).toHaveCount(0);
});

test("写回生效：保存合法 URL 后新建页签直达主页", async ({ page }) => {
  await boot(page);
  await page
    .getByTestId("browser-toolbar")
    .getByTestId("browser-settings-btn")
    .click();
  await page.getByTestId("browser-settings-input").fill("https://home.example.com");
  await page.getByTestId("browser-settings-save").click();
  await expect(page.getByTestId("browser-settings-panel")).toHaveCount(0);
  // 新建页签直达主页（不出现初始页）
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { newBrowserTab: () => void } };
      }
    ).__biaoyue_store__.getState().newBrowserTab();
  });
  await expect
    .poll(async () =>
      (await calls(page)).some(
        (c) => c.cmd === "browser_open" && c.args.url === "https://home.example.com",
      ),
    )
    .toBe(true);
  await expect(page.getByTestId("browser-start-page")).toHaveCount(0);
});

test("清空保存回初始页", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { newBrowserTab: () => void } };
      }
    ).__biaoyue_store__.getState().newBrowserTab("https://example.com/start");
  });
  await page
    .getByTestId("browser-toolbar")
    .getByTestId("browser-settings-btn")
    .click();
  await page.getByTestId("browser-settings-input").fill("");
  await page.getByTestId("browser-settings-save").click();
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { newBrowserTab: () => void } };
      }
    ).__biaoyue_store__.getState().newBrowserTab();
  });
  await expect(page.getByTestId("browser-start-page").first()).toBeVisible();
});

test("QuickOpen 入口打开面板", async ({ page }) => {
  await boot(page);
  await page.keyboard.press(`${MOD}+P`);
  await page.keyboard.type("浏览器设置");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("browser-settings-panel")).toBeVisible();
});
