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
        __biaoyue_store__: {
          getState: () => { setScene: (s: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
}

function calls(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_browser_calls__?: {
            cmd: string;
            args: Record<string, unknown>;
          }[];
        }
      ).__biaoyue_browser_calls__ ?? [],
  );
}

async function newBrowserTab(page: Page, url?: string) {
  await page.evaluate(
    ([u]) => {
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { newBrowserTab: (url?: string) => void };
          };
        }
      ).__biaoyue_store__
        .getState()
        .newBrowserTab(u);
    },
    [url],
  );
}

test("新页签显示初始页：无 webview 创建、地址栏空", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  // 非下沉态：#root 保持主题底色，防「一直透明」回归（对照下方 sink-probe 透明断言）。
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const root = document.getElementById("root");
        return root ? getComputedStyle(root).backgroundColor : null;
      }),
    )
    .not.toBe("rgba(0, 0, 0, 0)");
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

test("初始页首次导航：建签 + show + 下沉（否则原生层压在 DOM 上）", async ({
  page,
}) => {
  await boot(page);
  await newBrowserTab(page);
  await page.getByTestId("browser-start-search").fill("测试");
  await page.getByTestId("browser-start-search").press("Enter");
  // 首次导航 → browser_open（不是 navigate：此前无子 webview）
  await expect
    .poll(async () => (await calls(page)).some((c) => c.cmd === "browser_open"))
    .toBe(true);
  // 必须 show + 下沉：漏掉会让原生子 webview 盖住 DOM 弹层（真机反馈）
  await expect
    .poll(async () => (await calls(page)).some((c) => c.cmd === "browser_show"))
    .toBe(true);
  await expect
    .poll(async () =>
      (await calls(page)).some(
        (c) => c.cmd === "browser_probe_sink" && c.args.enable === true,
      ),
    )
    .toBe(true);
  await expect
    .poll(async () =>
      page.evaluate(() =>
        document.documentElement.classList.contains("sink-probe"),
      ),
    )
    .toBe(true);
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const root = document.getElementById("root");
        return root ? getComputedStyle(root).backgroundColor : null;
      }),
    )
    .toBe("rgba(0, 0, 0, 0)");
});

test("首次导航 show 携带 sink 参数（原子显示+下沉，子层不压 DOM 一帧）", async ({
  page,
}) => {
  await boot(page);
  await newBrowserTab(page);
  await page.getByTestId("browser-start-search").fill("测试");
  await page.getByTestId("browser-start-search").press("Enter");
  // browser_show 必须带 sink=true：Rust 侧 show 后立即反转层级，消除黑层压 DOM
  await expect
    .poll(async () =>
      (await calls(page)).some(
        (c) => c.cmd === "browser_show" && c.args.sink === true,
      ),
    )
    .toBe(true);
});

test("首屏遮罩：首次导航期间盖板在，loading=false 后撤（不露黑底）", async ({
  page,
}) => {
  await boot(page);
  await newBrowserTab(page);
  await page.getByTestId("browser-start-search").fill("测试");
  await page.getByTestId("browser-start-search").press("Enter");
  // 首次导航 → 子 webview 尚未绘制，遮罩立即可见（盖住原生黑底）
  await expect(page.getByTestId("browser-loading-cover")).toBeVisible();
  // mock 异步回灌 loading=false → 遮罩撤
  await expect(page.getByTestId("browser-loading-cover")).toHaveCount(0);
  // 遮罩不盖工具栏（地址栏仍可交互）
  await expect(page.getByTestId("browser-toolbar")).toBeVisible();
});

test("初始页页签切走：hide + 下沉关闭（卸载清理不依赖已导航）", async ({
  page,
}) => {
  await boot(page);
  // 文档页签 + 初始页浏览器页签
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string) => boolean;
    };
    w.__biaoyue_openFile__("/a.md", "# doc");
  });
  await newBrowserTab(page);
  // 先导航建签（否则无 webview 可 hide）
  await page.getByTestId("browser-start-search").fill("测试");
  await page.getByTestId("browser-start-search").press("Enter");
  await expect
    .poll(async () => (await calls(page)).some((c) => c.cmd === "browser_open"))
    .toBe(true);
  await expect
    .poll(async () =>
      page.evaluate(() =>
        document.documentElement.classList.contains("sink-probe"),
      ),
    )
    .toBe(true);

  // 切回文档页签 → BrowserView 卸载 → hide + 下沉关闭
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { switchTab: (id: string) => void };
      };
    };
    const st = w.__biaoyue_store__.getState();
    const docId = Object.keys(st.tabs).find(
      (id) => st.tabs[id].fileKind !== "browser",
    );
    if (docId) st.switchTab(docId);
  });
  await expect
    .poll(async () => (await calls(page)).some((c) => c.cmd === "browser_hide"))
    .toBe(true);
  await expect
    .poll(async () =>
      page.evaluate(() =>
        document.documentElement.classList.contains("sink-probe"),
      ),
    )
    .toBe(false);
});
