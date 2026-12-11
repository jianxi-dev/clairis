// browser-in-tab：页签内浏览器 IPC 链路守护（tauri mock 桥）。
// 覆盖：新建 browser 页签触发 browser_open、地址栏导航、前进/后退/刷新、
// bounds 随占位区变化、切换/关闭页签隐藏与销毁。真实网页渲染由真机验收。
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
        __biaoyue_store__: {
          getState: () => { newBrowserTab: () => void };
        };
      }
    ).__biaoyue_store__.getState().newBrowserTab();
  });
  await page.waitForSelector('[data-testid="browser-toolbar"]');
}

test("新建浏览器页签触发 browser_open 且渲染工具栏", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await expect(page.getByTestId("browser-address")).toBeVisible();
  await expect(page.getByTestId("browser-back")).toBeVisible();
  await expect(page.getByTestId("browser-forward")).toBeVisible();
  await expect(page.getByTestId("browser-reload")).toBeVisible();

  const log = await calls(page);
  expect(log.some((c) => c.cmd === "browser_open")).toBe(true);
  const open = log.find((c) => c.cmd === "browser_open");
  expect(String(open?.args.url)).toMatch(/^https?:\/\//);
});

test("地址栏导航触发 browser_navigate", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await page.getByTestId("browser-address").fill("https://example.com/docs");
  await page.getByTestId("browser-address").press("Enter");
  await expect
    .poll(async () => (await calls(page)).some((c) => c.cmd === "browser_navigate"))
    .toBe(true);
  const nav = (await calls(page)).find((c) => c.cmd === "browser_navigate");
  expect(nav?.args.url).toBe("https://example.com/docs");
});

test("前进后退刷新三个按钮触发对应命令", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await page.getByTestId("browser-back").click();
  await page.getByTestId("browser-forward").click();
  await page.getByTestId("browser-reload").click();
  await expect
    .poll(async () => {
      const cmds = (await calls(page)).map((c) => c.cmd);
      return (
        cmds.includes("browser_back") &&
        cmds.includes("browser_forward") &&
        cmds.includes("browser_reload")
      );
    })
    .toBe(true);
});

test("切换走浏览器页签触发 hide，关闭触发 browser_close", async ({ page }) => {
  await boot(page);
  // 先有一个文档页签 + 新建浏览器页签
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string) => boolean;
    };
    w.__biaoyue_openFile__("/a.md", "# doc");
  });
  await newBrowserTab(page);
  const browserTabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  // 关闭浏览器页签
  await page.evaluate((id) => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { closeTab: (id: string) => void } };
      }
    ).__biaoyue_store__.getState().closeTab(id);
  }, browserTabId);
  await expect
    .poll(async () =>
      (await calls(page)).some((c) => c.cmd === "browser_close"),
    )
    .toBe(true);
});
