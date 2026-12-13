// 地址栏增强（BR-17，票 2.1/3.1）：行内补全幽灵文字 + Tab 接受、已开页签
// 切换提示、非聚焦隐藏 https:// 前缀、公网 http 警示。mock 历史为
// example.com/a 与 /b（tauri-mock.js）；mock 不回灌 browser://state，涉及
// 运行态 URL 的用例手动 emit（与真实链路一致的负载形态）。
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

async function newBrowserTab(page: Page, url?: string) {
  await page.evaluate(([u]) => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { newBrowserTab: (url?: string) => void } };
      }
    ).__biaoyue_store__.getState().newBrowserTab(u);
  }, [url]);
  await page.waitForSelector('[data-testid="browser-toolbar"]');
}

test("行内补全：输入前缀出幽灵文字，Tab 接受完整候选", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const address = page.getByTestId("browser-address");
  await address.click();
  await address.fill("https://example.com/");
  await expect(page.getByTestId("browser-address-completion")).toBeVisible();
  await address.press("Tab");
  // loadHistory 反转 mock 数组（最新在前）→ 候选为 /b
  await expect(page.getByTestId("browser-address")).toHaveValue(
    "https://example.com/b",
  );
  // 全等后幽灵消失
  await expect(page.getByTestId("browser-address-completion")).toHaveCount(0);
});

test("命中已开页签：建议区出切换行，选中不新建页签", async ({ page }) => {
  await boot(page);
  // 第二个页签直接带 URL 创建（store 语义：path 即 URL）
  await newBrowserTab(page, "https://example.com/a");
  const countBefore = await page.evaluate(
    () =>
      Object.keys(
        (
          window as unknown as {
            __biaoyue_store__: { getState: () => { tabs: Record<string, unknown> } };
          }
        ).__biaoyue_store__.getState().tabs,
      ).length,
  );
  const address = page.getByTestId("browser-address");
  await address.click();
  await address.fill("https://example.com/a");
  await expect(page.getByTestId("browser-address-switch-tab")).toBeVisible();
  await page.getByTestId("browser-address-switch-tab").click();
  const countAfter = await page.evaluate(
    () =>
      Object.keys(
        (
          window as unknown as {
            __biaoyue_store__: { getState: () => { tabs: Record<string, unknown> } };
          }
        ).__biaoyue_store__.getState().tabs,
      ).length,
  );
  expect(countAfter).toBe(countBefore);
  await expect(page.getByTestId("browser-address-suggestions")).toHaveCount(0);
});

test("地址显示：非聚焦隐藏 https://，聚焦恢复完整；公网 http 恒完整", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  const address = page.getByTestId("browser-address");
  // 回灌 https 运行态（与真实 browser://state 负载一致）→ 非聚焦显示去前缀
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://state", {
      tabId: id,
      url: "https://example.com/docs",
      title: "",
      loading: false,
      canGoBack: true,
      canGoForward: false,
    });
  }, [tabId]);
  // 新签挂载会自动聚焦地址栏——先失焦再断言非聚焦形态
  await address.blur();
  await expect(address).toHaveValue("example.com/docs");
  // 聚焦恢复完整
  await address.click();
  await expect(address).toHaveValue("https://example.com/docs");
  await address.blur();
  // 公网 http：非聚焦保留 scheme（且带警示色档）
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://state", {
      tabId: id,
      url: "http://example.com/page",
      title: "",
      loading: false,
      canGoBack: true,
      canGoForward: false,
    });
  }, [tabId]);
  await expect(address).toHaveValue("http://example.com/page");
  await expect(address).toHaveClass(/app-danger/);
});

test("裸词补全：输入域名前缀出幽灵文字（晨测反馈 #4）", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const address = page.getByTestId("browser-address");
  await address.click();
  await address.fill("example.co");
  await expect(page.getByTestId("browser-address-completion")).toBeVisible();
  await address.press("Tab");
  await expect(page.getByTestId("browser-address")).toHaveValue(
    "https://example.com/b",
  );
});

test("补全候选行兜底：可见可点，点击回填（晨测二轮反馈 #4）", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const address = page.getByTestId("browser-address");
  await address.click();
  await address.fill("example.co");
  await expect(page.getByTestId("browser-address-completion-row")).toBeVisible();
  await page.getByTestId("browser-address-completion-row").click();
  await expect(page.getByTestId("browser-address")).toHaveValue(
    "https://example.com/b",
  );
});

test("www 前缀剥离补全（晨测三轮 #4：历史存 www.bilibili.com）", async ({ page }) => {
  // mock 历史为 example.com 两条，www 场景经纯函数单测覆盖；此处验证
  // host 回落路径在 UI 上出候选行。
  await boot(page);
  await newBrowserTab(page);
  const address = page.getByTestId("browser-address");
  await address.click();
  await address.fill("example");
  await expect(page.getByTestId("browser-address-completion-row")).toBeVisible();
});
