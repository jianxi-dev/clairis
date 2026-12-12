// 右键菜单（BR-15，票 3.1）：桥 'context' 消息 → 自绘菜单出现/动作/置灰/
// 点击外部关闭。真实 guest 采集与 preventDefault 只在真机可见（headless 用
// mock 事件回灌宿主侧链路）；真机验收项见 design D3 与批收口 4.2。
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

async function emitContext(
  page: Page,
  tabId: string,
  payload: Record<string, unknown>,
) {
  await page.evaluate(([id, p]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://bridge", { tabId: id, type: "context", payload: p });
  }, [tabId, payload]);
}

test("链接右键：菜单含新页签打开/复制链接地址，动作新建页签并加载链接", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  await emitContext(page, tabId, {
    linkUrl: "https://example.com/target",
    imgSrc: null,
    selection: null,
    x: 120,
    y: 80,
  });
  await expect(page.getByTestId("browser-context-menu")).toBeVisible();
  await expect(page.getByTestId("browser-context-open-tab")).toBeVisible();
  await expect(page.getByTestId("browser-context-copy-link")).toBeVisible();
  // 系统默认菜单由 preventDefault 抑制——真机验收项（headless 无法断言原生菜单）。

  await page.getByTestId("browser-context-open-tab").click();
  // 菜单关闭（动作执行后无残留）
  await expect(page.getByTestId("browser-context-menu")).toHaveCount(0);
  // 新页签创建并直接导航到链接（新建时 browser_open 带 url）
  await expect
    .poll(async () => {
      const opens = (await calls(page)).filter((c) => c.cmd === "browser_open");
      return opens.some((c) => c.args.url === "https://example.com/target");
    })
    .toBe(true);
});

test("空白右键：后退/前进/刷新按栈态置灰", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  await emitContext(page, tabId, { linkUrl: null, imgSrc: null, selection: null, x: 60, y: 40 });
  await expect(page.getByTestId("browser-context-menu")).toBeVisible();
  // 初始栈空：后退/前进均置灰
  await expect(page.getByTestId("browser-context-back")).toBeDisabled();
  await expect(page.getByTestId("browser-context-forward")).toBeDisabled();
  await expect(page.getByTestId("browser-context-reload")).toBeEnabled();

  // 栈态回灌 canGoForward → 前进启用
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://state", {
      tabId: id,
      url: "https://example.com/a",
      title: "",
      loading: false,
      canGoBack: true,
      canGoForward: true,
    });
  }, [tabId]);
  await emitContext(page, tabId, { linkUrl: null, imgSrc: null, selection: null, x: 60, y: 40 });
  await expect(page.getByTestId("browser-context-forward")).toBeEnabled();
});

test("点击外部关闭菜单且不触发动作", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  await emitContext(page, tabId, { linkUrl: null, imgSrc: null, selection: null, x: 60, y: 40 });
  await expect(page.getByTestId("browser-context-menu")).toBeVisible();
  const before = (await calls(page)).filter((c) => c.cmd === "browser_back" || c.cmd === "browser_forward" || c.cmd === "browser_reload").length;
  // 点菜单外区域
  await page.mouse.click(400, 400);
  await expect(page.getByTestId("browser-context-menu")).toHaveCount(0);
  const after = (await calls(page)).filter((c) => c.cmd === "browser_back" || c.cmd === "browser_forward" || c.cmd === "browser_reload").length;
  expect(after).toBe(before);
});
