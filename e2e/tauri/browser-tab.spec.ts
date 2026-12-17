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
  await page.waitForSelector('[data-testid="browser-toolbar"]');
}

test("新建浏览器页签渲染工具栏（BR-21：初始页不建子 webview）", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await expect(page.getByTestId("browser-address")).toBeVisible();
  await expect(page.getByTestId("browser-back")).toBeVisible();
  await expect(page.getByTestId("browser-forward")).toBeVisible();
  await expect(page.getByTestId("browser-reload")).toBeVisible();
  await expect(page.getByTestId("browser-start-page")).toBeVisible();

  // BR-21：空 path 初始页不创建子 webview（browser_open 只在首次导航时触发）。
  const log = await calls(page);
  expect(log.some((c) => c.cmd === "browser_open")).toBe(false);
});

test("地址栏导航（初始页首次导航）触发 browser_open 并下沉", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await page.getByTestId("browser-address").fill("https://example.com/docs");
  await page.getByTestId("browser-address").press("Enter");
  await expect
    .poll(async () => (await calls(page)).some((c) => c.cmd === "browser_open"))
    .toBe(true);
  const open = (await calls(page)).find((c) => c.cmd === "browser_open");
  expect(open?.args.url).toBe("https://example.com/docs");
  // 首次导航后必须 show + 下沉（否则原生层压在 DOM 上，弹层被盖住）。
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
});

test("直达 URL 挂载：首屏遮罩立即在（子层未绘制不露黑），loading=false 后撤", async ({ page }) => {
  await boot(page);
  // 带 URL 新建页签 = browserHome 直达 / 会话恢复路径：挂载即 loading=true
  // 且尚无子 webview，遮罩必须立即出现（否则原生黑底透出）。
  await newBrowserTab(page, "https://example.com/direct");
  await expect(page.getByTestId("browser-loading-cover")).toBeVisible();
  // mock 异步回灌 loading=false → 撤
  await expect(page.getByTestId("browser-loading-cover")).toHaveCount(0);
});

test("切页签复位遮罩：A 已就绪切到仍在加载的 B，B 盖板出现、A 状态不漏", async ({ page }) => {
  await boot(page);
  // A：带 URL 建签，等 loading=false（遮罩撤）
  await newBrowserTab(page, "https://example.com/a");
  await expect(page.getByTestId("browser-loading-cover")).toHaveCount(0);
  const aId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  // B：带 URL 建签，仍在 loading（mock 50ms 后才回灌 false）
  await newBrowserTab(page, "https://example.com/b");
  await expect(page.getByTestId("browser-loading-cover")).toBeVisible();
  // 切回 A：A 已 loading=false → 遮罩必须撤（不得漏 B 的 pageReady=false）
  await page.evaluate((id) => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { switchTab: (i: string) => void } };
      }
    ).__biaoyue_store__.getState().switchTab(id);
  }, aId);
  await expect(page.getByTestId("browser-loading-cover")).toHaveCount(0);
  // 切回 B：B 此时已 loading=false → 遮罩撤
  const bId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  await page.evaluate((id) => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { switchTab: (i: string) => void } };
      }
    ).__biaoyue_store__.getState().switchTab(id);
  }, bId);
  await expect(page.getByTestId("browser-loading-cover")).toHaveCount(0);
});

test("后退/前进按钮随栈态启停并触发对应命令", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page, "https://example.com/start");
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );

  // 初始栈空：后退/前进均禁用（点击不产生命令调用）
  await expect(page.getByTestId("browser-back")).toBeDisabled();
  await expect(page.getByTestId("browser-forward")).toBeDisabled();
  await page.getByTestId("browser-back").click({ force: true });
  await page.getByTestId("browser-forward").click({ force: true });
  expect(
    (await calls(page)).some((c) => c.cmd === "browser_back" || c.cmd === "browser_forward"),
  ).toBe(false);

  // 事件回灌 canGoBack → 后退启用，点击触发 browser_back
  await page.evaluate(([id]) => {
    const w = window as unknown as {
      __mock_emit__: (event: string, payload: unknown) => void;
      __biaoyue_browser_state_touched__: boolean;
    };
    // 声明栈态由本测试显式驱动，mock 的自动 loading=false 事件不得覆盖。
    w.__biaoyue_browser_state_touched__ = true;
    w.__mock_emit__("browser://state", {
      tabId: id,
      url: "https://example.com/a",
      title: "",
      loading: false,
      canGoBack: true,
      canGoForward: false,
    });
  }, [tabId]);
  await expect(page.getByTestId("browser-back")).toBeEnabled();
  await expect(page.getByTestId("browser-forward")).toBeDisabled();
  await page.getByTestId("browser-back").click();
  await expect
    .poll(async () => (await calls(page)).some((c) => c.cmd === "browser_back"))
    .toBe(true);

  // 事件回灌 canGoForward → 前进启用，点击触发 browser_forward
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://state", {
      tabId: id,
      url: "https://example.com/b",
      title: "",
      loading: false,
      canGoBack: true,
      canGoForward: true,
    });
  }, [tabId]);
  await expect(page.getByTestId("browser-forward")).toBeEnabled();
  await page.getByTestId("browser-forward").click();
  await expect
    .poll(async () => (await calls(page)).some((c) => c.cmd === "browser_forward"))
    .toBe(true);

  // 刷新不受栈态影响
  await page.getByTestId("browser-reload").click();
  await expect
    .poll(async () => (await calls(page)).some((c) => c.cmd === "browser_reload"))
    .toBe(true);
});

test("切换走浏览器页签触发 hide，关闭触发 browser_close", async ({ page }) => {
  await boot(page);
  // 先有一个文档页签 + 新建浏览器页签（带 URL，确保子 webview 已建）
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string) => boolean;
    };
    w.__biaoyue_openFile__("/a.md", "# doc");
  });
  await newBrowserTab(page, "https://example.com/tab");
  const browserTabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  // 切回文档页签：BrowserView 卸载 → hide + 下沉关闭
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { switchTab: (id: string) => void } };
    };
    const st = w.__biaoyue_store__.getState();
    const docId = Object.keys(st.tabs).find(
      (id) => st.tabs[id].fileKind !== "browser",
    );
    if (docId) st.switchTab(docId);
  });
  await expect
    .poll(async () =>
      (await calls(page)).some((c) => c.cmd === "browser_hide"),
    )
    .toBe(true);
  await expect
    .poll(async () =>
      page.evaluate(() =>
        document.documentElement.classList.contains("sink-probe"),
      ),
    )
    .toBe(false);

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

test("地址栏历史建议：匹配 mock 历史、↓ 选择、Enter 导航选中项", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page, "https://example.com/start");
  const address = page.getByTestId("browser-address");
  await address.click();
  await address.fill("example.com");
  await expect(page.getByTestId("browser-address-suggestions")).toBeVisible();
  // 行 0 默认动作 + 2 条 mock 历史匹配
  await expect(page.getByTestId("browser-address-suggestion-default")).toContainText("打开");
  const suggestions = page.getByTestId("browser-address-suggestion");
  await expect(suggestions).toHaveCount(2);
  // ↓ 一次：行 0 → 第 1 条建议（mock 最新在前 = example.com/b）
  await address.press("ArrowDown");
  await expect(suggestions.nth(0)).toHaveAttribute("data-active", "true");
  // Enter 导航选中项（已建 webview → browser_navigate）
  await address.press("Enter");
  await expect
    .poll(async () => {
      const nav = (await calls(page))
        .filter((c) => c.cmd === "browser_navigate")
        .pop();
      return nav?.args.url;
    })
    .toBe("https://example.com/b");
  // Escape 关闭建议层（换查询串确保触发 change 复位 dismissed）
  await address.fill("example");
  await expect(page.getByTestId("browser-address-suggestions")).toBeVisible();
  await address.press("Escape");
  await expect(page.getByTestId("browser-address-suggestions")).not.toBeVisible();
});

test("外部 scheme 确认条：确认后走系统打开、取消不触发", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  const emitExternal = (url: string) =>
    page.evaluate(([id, u]) => {
      (
        window as unknown as {
          __mock_emit__: (event: string, payload: unknown) => void;
        }
      ).__mock_emit__("browser://external", { tabId: id, url: u });
    }, [tabId, url]);

  // 取消：不触发系统打开
  await emitExternal("mailto:someone@example.com");
  await expect(page.getByTestId("browser-external-confirm")).toBeVisible();
  await page.getByTestId("browser-external-cancel").click();
  await expect(page.getByTestId("browser-external-confirm")).not.toBeVisible();
  expect(
    (await calls(page)).some((c) => c.cmd === "browser_open_external"),
  ).toBe(false);

  // 确认：走 browser_open_external
  await emitExternal("mailto:someone@example.com");
  await page.getByTestId("browser-external-open").click();
  await expect(page.getByTestId("browser-external-confirm")).not.toBeVisible();
  await expect
    .poll(async () =>
      (await calls(page)).some(
        (c) =>
          c.cmd === "browser_open_external" &&
          c.args.url === "mailto:someone@example.com",
      ),
    )
    .toBe(true);
});

test("下载完成事件 → 应用提示（BR-13）", async ({ page }) => {
  await boot(page);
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
    ).__mock_emit__("browser://download", {
      url: "https://example.com/setup.zip",
      path: "/Users/me/Downloads/setup.zip",
      success: true,
    });
  }, [tabId]);
  await expect(page.getByTestId("app-notice")).toContainText("下载完成");
  await expect(page.getByTestId("app-notice")).toContainText("setup.zip");
});

test("外部 scheme 会话记忆：确认过一次后同 host 直接放行（晨测反馈 #1）", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  // 新签挂载自动聚焦地址栏，建议层（切换到已开页签行）会盖住确认条——先失焦。
  await page.getByTestId("browser-address").blur();
  const emitExternal = (url: string) =>
    page.evaluate(([id, u]) => {
      (
        window as unknown as {
          __mock_emit__: (event: string, payload: unknown) => void;
        }
      ).__mock_emit__("browser://external", { tabId: id, url: u });
    }, [tabId, url]);

  // 第一次：弹确认条，点「打开」记录 host
  await emitExternal("mailto:someone@example.com");
  await expect(page.getByTestId("browser-external-confirm")).toBeVisible();
  await page.getByTestId("browser-external-open").click();
  await expect(page.getByTestId("browser-external-confirm")).not.toBeVisible();
  const first = (await calls(page)).filter(
    (c) => c.cmd === "browser_open_external",
  ).length;
  expect(first).toBe(1);

  // 第二次同 host：不再弹确认条，直接放行
  await emitExternal("mailto:other@example.com");
  await page.waitForTimeout(200);
  await expect(page.getByTestId("browser-external-confirm")).toHaveCount(0);
  await expect
    .poll(async () =>
      (await calls(page)).filter((c) => c.cmd === "browser_open_external").length,
    )
    .toBe(2);
});

test("右键不渲染自绘菜单（BR-15 改系统原生承载，晨测二轮）", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await page.getByTestId("browser-placeholder").click({ button: "right" });
  await page.waitForTimeout(200);
  await expect(page.getByTestId("browser-context-menu")).toHaveCount(0);
  // 页面（工具栏）仍在，未被任何遮挡逻辑隐藏
  await expect(page.getByTestId("browser-toolbar")).toBeVisible();
});
