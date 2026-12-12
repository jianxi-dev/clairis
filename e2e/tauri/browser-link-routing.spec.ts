// 链接路由策略（BR-16，票 1.1）：策略② window.open/target=_blank → 新页签；
// 策略① → 当前页签导航。真实站点行为（OAuth、真实 _blank）由真机验收。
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

async function newBrowserTab(page: Page) {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { newBrowserTab: () => void } };
      }
    ).__biaoyue_store__.getState().newBrowserTab();
  });
  await page.waitForSelector('[data-testid="browser-toolbar"]');
}

test("策略②（默认）：linkroute 事件新建页签加载目标 URL", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await page.evaluate(() => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://linkroute", {
      tabId: "src",
      url: "https://example.com/opened",
    });
  });
  // 新页签创建且 browser_open 直接带目标 URL
  await expect
    .poll(async () =>
      (await calls(page)).some(
        (c) => c.cmd === "browser_open" && c.args.url === "https://example.com/opened",
      ),
    )
    .toBe(true);
});

test("非法 payload（缺 url）不建签", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const countBefore = await page.evaluate(() =>
    Object.keys(
      (
        window as unknown as {
          __biaoyue_store__: { getState: () => { tabs: Record<string, unknown> } };
        }
      ).__biaoyue_store__.getState().tabs,
    ).length,
  );
  // Rust 侧按策略分流：current-tab 时 eval 当前页跳转不 emit 事件——前端
  // 唯一可 mock 链路是事件路径；策略①分流由 policy/linkroute 纯函数单测 +
  // 真机覆盖。本用例锁前端防御语义：无 url 不动作。
  await page.evaluate(() => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://linkroute", { tabId: "src" });
  });
  await page.waitForTimeout(200);
  const countAfter = await page.evaluate(() =>
    Object.keys(
      (
        window as unknown as {
          __biaoyue_store__: { getState: () => { tabs: Record<string, unknown> } };
        }
      ).__biaoyue_store__.getState().tabs,
    ).length,
  );
  expect(countAfter).toBe(countBefore);
});
