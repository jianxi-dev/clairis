// 页内查找条（BR-14，票 2.1）：⌘F 按 fileKind 分流、查找指令下发、计数
// 回传更新、Esc 关闭清除。真实 guest 高亮（CSS Custom Highlight API）只在
// 真机可见，headless 用 mock 事件回灌 + 命令记录断言宿主侧链路。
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

async function pressCmdF(page: Page) {
  // 真实按键驱动（QG-4）：⌘F / Ctrl+F。
  const isMac = process.platform === "darwin";
  await page.keyboard.press(isMac ? "Meta+f" : "Control+f");
}

test("browser 页签 ⌘F 打开查找条，编辑器搜索浮窗不弹", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await pressCmdF(page);
  await expect(page.getByTestId("browser-find-bar")).toBeVisible();
  await expect(page.getByTestId("browser-find-input")).toBeFocused();
  await expect(page.locator('[data-testid="search-float"]')).toHaveCount(0);
});

test("编辑器页签 ⌘F 仍打开搜索浮窗，查找条不弹", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string) => boolean;
      __biaoyue_store__: { getState: () => { setEditorMode: (m: string) => void } };
    };
    w.__biaoyue_openFile__("/a.md", "# 文档");
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 15000 });
  await pressCmdF(page);
  await expect(page.getByTestId("search-float")).toBeVisible();
  await expect(page.getByTestId("browser-find-bar")).toHaveCount(0);
});

test("输入查询词下发 find 指令，桥回传更新计数", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await pressCmdF(page);
  await page.getByTestId("browser-find-input").fill("例");
  await expect
    .poll(async () => {
      const found = (await calls(page)).filter((c) => c.cmd === "browser_find");
      return found.length > 0 ? found[found.length - 1].args : null;
    })
    .toEqual({ action: "find", arg: "例", tabId: expect.any(String) });

  // 桥回传「当前/总数」→ 计数文本更新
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
      payload: { action: "result", total: 7, current: 3 },
    });
  }, [tabId]);
  await expect(page.getByTestId("browser-find-count")).toHaveText("3/7");
});

test("Enter 跳转环形计数，Esc 关闭并下发 clear", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  await pressCmdF(page);
  await page.getByTestId("browser-find-input").fill("例");
  // 回灌结果：共 2 条，当前第 1 条
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://bridge", {
      tabId: id,
      type: "find",
      payload: { action: "result", total: 2, current: 1 },
    });
  }, [tabId]);
  await expect(page.getByTestId("browser-find-count")).toHaveText("1/2");

  // Enter：向后到第 2 条
  await page.getByTestId("browser-find-input").press("Enter");
  await expect(page.getByTestId("browser-find-count")).toHaveText("2/2");
  await expect
    .poll(async () => {
      const found = (await calls(page)).filter((c) => c.cmd === "browser_find");
      return found[found.length - 1]?.args;
    })
    .toEqual({ action: "goto", arg: "2", tabId: expect.any(String) });

  // 尾部再 Enter：环形回第 1 条
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://bridge", {
      tabId: id,
      type: "find",
      payload: { action: "result", total: 2, current: 2 },
    });
  }, [tabId]);
  await page.getByTestId("browser-find-input").press("Enter");
  await expect
    .poll(async () => {
      const found = (await calls(page)).filter((c) => c.cmd === "browser_find");
      return found[found.length - 1]?.args;
    })
    .toEqual({ action: "goto", arg: "1", tabId: expect.any(String) });

  // Esc：查找条关闭 + clear 下发
  await page.getByTestId("browser-find-input").press("Escape");
  await expect(page.getByTestId("browser-find-bar")).not.toBeVisible();
  await expect
    .poll(async () => {
      const found = (await calls(page)).filter((c) => c.cmd === "browser_find");
      return found[found.length - 1]?.args;
    })
    .toEqual({ action: "clear", arg: null, tabId: expect.any(String) });
});

test("清空输入下发 clear，计数复位", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  await pressCmdF(page);
  const input = page.getByTestId("browser-find-input");
  await input.fill("例");
  await expect
    .poll(async () =>
      (await calls(page)).some((c) => c.cmd === "browser_find"),
    )
    .toBe(true);
  await input.fill("");
  await expect
    .poll(async () => {
      const found = (await calls(page)).filter((c) => c.cmd === "browser_find");
      return found[found.length - 1]?.args;
    })
    .toEqual({ action: "clear", arg: null, tabId: expect.any(String) });
  await expect(page.getByTestId("browser-find-count")).toHaveText("0/0");
});

test("查找条上一个/下一个按钮（晨测反馈 #2）", async ({ page }) => {
  await boot(page);
  await newBrowserTab(page);
  const tabId = await page.evaluate(() =>
    (window as unknown as {
      __biaoyue_store__: { getState: () => { activeTabId: string } };
    }).__biaoyue_store__.getState().activeTabId,
  );
  await page.keyboard.press(process.platform === "darwin" ? "Meta+f" : "Control+f");
  await page.getByTestId("browser-find-input").fill("例");
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://bridge", {
      tabId: id,
      type: "find",
      payload: { action: "result", total: 3, current: 1 },
    });
  }, [tabId]);
  await expect(page.getByTestId("browser-find-count")).toHaveText("1/3");
  // 「下一个」按钮：+1
  await page.getByTestId("browser-find-next").click();
  await expect(page.getByTestId("browser-find-count")).toHaveText("2/3");
  await expect
    .poll(async () => {
      const found = (await calls(page)).filter((c) => c.cmd === "browser_find");
      return found[found.length - 1]?.args;
    })
    .toEqual({ action: "goto", arg: "2", tabId: expect.any(String) });
  // 「上一个」按钮：-1
  await page.evaluate(([id]) => {
    (
      window as unknown as {
        __mock_emit__: (event: string, payload: unknown) => void;
      }
    ).__mock_emit__("browser://bridge", {
      tabId: id,
      type: "find",
      payload: { action: "result", total: 3, current: 2 },
    });
  }, [tabId]);
  await page.getByTestId("browser-find-prev").click();
  await expect(page.getByTestId("browser-find-count")).toHaveText("1/3");
});

test("guest ⌘F 上报唤起查找条（晨测三轮 #3：焦点在子 webview 时主界面收不到按键）", async ({ page }) => {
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
      type: "hotkey",
      payload: { key: "find" },
    });
  }, [tabId]);
  await expect(page.getByTestId("browser-find-bar")).toBeVisible();
});
