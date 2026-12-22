// browser-agent-actions-6b（票 1.1 起）：浏览器动作层 e2e（tauri mock 桥）。
// 真实 WKWebView 动作执行归真机清单；本文件走 mock 驱动 UI 与回合参数，作防退化守卫。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const ART = path.join(process.cwd(), ".artifacts/3064");

function shot(page: Page, name: string) {
  mkdirSync(ART, { recursive: true });
  return page.screenshot({ path: path.join(ART, `${name}.png`) });
}

async function setWorkspaceScene(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
      __biaoyue_editor_store__: {
        getState: () => { setConfig: (patch: Record<string, unknown>) => void };
      };
    };
    w.__biaoyue_store__.getState().setScene("workspace");
    w.__biaoyue_editor_store__.getState().setConfig({ aiConfirmDensity: "never" });
  });
}

async function openSidebar(page: Page) {
  await setWorkspaceScene(page);
  if ((await page.locator("[data-agent-sidebar]").count()) === 0) {
    await page.click('[data-testid="pane-toggle-right"]');
  }
  await page.waitForSelector("[data-agent-sidebar]");
  await page.waitForSelector("[data-agent-chips]");
}

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSidebar(page);
}

async function createBrowserTab(page: Page, url: string): Promise<string> {
  return page.evaluate((u) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { newBrowserTab: (url?: string) => string };
      };
    };
    return w.__biaoyue_store__.getState().newBrowserTab(u);
  }, url);
}

async function agentCallCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as { __biaoyue_agent_calls__?: unknown[] };
    return (w.__biaoyue_agent_calls__ ?? []).length;
  });
}

async function submitTurn(page: Page, text: string): Promise<void> {
  const before = await agentCallCount(page);
  const input = page.locator("[data-agent-sidebar] [data-ai-input]");
  await input.fill(text);
  await input.press("Enter");
  const confirm = page.locator("[data-ai-confirm-ok]");
  try {
    await confirm.waitFor({ state: "visible", timeout: 700 });
    await confirm.click();
  } catch {
    // 非首次同类提交直接进入回合，无确认卡。
  }
  await expect.poll(() => agentCallCount(page)).toBeGreaterThan(before);
}

test("低风险动作 browser_action navigate 免确认执行：地址栏更新 + 任务步骤含 action/url（票 1.1）", async ({
  page,
}) => {
  await boot(page);
  await createBrowserTab(page, "https://p0.example/");
  const address = page.getByTestId("browser-address");
  await expect(address).toBeVisible();
  await expect(address).toHaveValue("p0.example/");
  // 等 browser_open 首屏 finished 事件落完，避免与导航态断言竞态。
  await page.waitForTimeout(150);

  await submitTurn(page, "browser_action navigate https://example.com/next");
  // 地址栏展示去掉协议头；store 中保存完整 URL。
  await expect(address).toHaveValue("example.com/next");
  const tabUrl = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { tabs: Record<string, { browserState?: { url?: string } }> };
      };
    };
    const tabs = Object.values(w.__biaoyue_store__.getState().tabs);
    return tabs[tabs.length - 1]?.browserState?.url ?? "";
  });
  expect(tabUrl).toBe("https://example.com/next");
  await shot(page, "01-navigate-state");

  const calls = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_browser_action_calls__?: Array<{
        action: string;
        url: string;
        tabId: string;
      }>;
    };
    return w.__biaoyue_browser_action_calls__ ?? [];
  });
  expect(calls.length).toBeGreaterThanOrEqual(1);
  expect(calls[calls.length - 1].action).toBe("navigate");
  expect(calls[calls.length - 1].url).toBe("https://example.com/next");

  const task = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_browser_tasks__?: Array<{
        steps: Array<{ tool?: string; action?: string; url?: string }>;
      }>;
    };
    const tasks = w.__biaoyue_browser_tasks__ ?? [];
    return tasks.length > 0 ? tasks[tasks.length - 1] : null;
  });
  expect(task).not.toBeNull();
  const actionStep = task!.steps.find((s) => s.tool === "browser_action");
  expect(actionStep).toBeTruthy();
  expect(actionStep!.action).toBe("navigate");
  expect(actionStep!.url).toBe("https://example.com/next");
});
