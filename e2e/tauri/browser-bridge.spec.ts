// JS 注入桥（browser-batch4 票 1.1）：browser://bridge 事件到达 BrowserView
// 分发表的守护。真实 guest 侧行为（initialization_script 注入、
// biaoyue-bridge:// 导航拦截）只在真机可见，headless 用 mock 事件回灌；
// 探针为 BrowserView 的 dev-only console 日志。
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

test("browser://bridge 消息到达分发表（console 探针）", async ({ page }) => {
  const bridgeLogs: string[] = [];
  page.on("console", (m) => {
    if (m.text().includes("[browser] bridge")) bridgeLogs.push(m.text());
  });
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://bridge", {
      tabId: id,
      type: "find",
      payload: { action: "find", query: "例" },
    });
  }, [tabId]);
  await expect.poll(() => bridgeLogs.length).toBeGreaterThan(0);
  expect(bridgeLogs[0]).toContain("type= find");
});

test("其它页签的桥消息不串扰到当前页签", async ({ page }) => {
  const bridgeLogs: string[] = [];
  page.on("console", (m) => {
    if (m.text().includes("[browser] bridge")) bridgeLogs.push(m.text());
  });
  await boot(page);
  await newBrowserTab(page);
  await page.evaluate(() => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://bridge", {
      tabId: "不存在的页签",
      type: "find",
      payload: null,
    });
  });
  await page.waitForTimeout(300);
  expect(bridgeLogs).toHaveLength(0);
});

test("未消费类型静默忽略（不抛错、无 console error）", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://bridge", {
      tabId: id,
      type: "future-type",
      payload: null,
    });
  }, [tabId]);
  await page.waitForTimeout(300);
  const bridgeErrors = errors.filter((t) => t.includes("bridge"));
  expect(bridgeErrors).toHaveLength(0);
});
