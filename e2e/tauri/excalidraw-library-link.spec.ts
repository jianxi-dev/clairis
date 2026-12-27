import { test, expect, type Page } from "@playwright/test";

/**
 * 素材库链路（excalidraw-editor-4 1.7 / A-7.1 A-7.2 A-7.3）。
 *
 * 断言（功能语言）：
 * - 编辑态点「浏览素材库」打开应用内浏览器页签后切回白板：仍是编辑态
 *   （编辑工具条在，非只读预览）；
 * - 素材库页「Add to Excalidraw」/ `#addLibrary=` 深链被拦截并导入本应用当前
 *   编辑器（素材库条目 +≥1），不加载本应用副本页；
 * - 点「浏览素材库」右侧「...」菜单的打开 / 导入：弹系统本地文件选择窗口，
 *   选择 `.excalidrawlib` 后导入成功（库条目 +≥1），无「错误 / 无法加载素材库」。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DEFAULT_SCENE = `
  window.__biaoyue_excalidraw_scene__ = {
    elements: [
      { id: "rect-1", kind: "rectangle", x: 20, y: 20, width: 120, height: 60,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: null, fontSize: null, points: [] }
    ],
    diagnostics: []
  };
`;

/** 一份最小合法 `.excalidrawlib`（v2：type + version + libraryItems）。 */
const LIBRARY_JSON = JSON.stringify({
  type: "excalidrawlib",
  version: 2,
  source: "biaoyue-test",
  libraryItems: [
    {
      id: "lib-item-1",
      status: "unpublished",
      created: 1,
      elements: [
        {
          id: "lib-rect-1",
          type: "rectangle",
          x: 0,
          y: 0,
          width: 100,
          height: 50,
          angle: 0,
          strokeColor: "#1e1e1e",
          backgroundColor: "transparent",
          fillStyle: "solid",
          strokeWidth: 2,
          strokeStyle: "solid",
          roughness: 1,
          opacity: 100,
          seed: 11,
          roundness: null,
          isDeleted: false,
          boundElements: null,
          updated: 1,
          link: null,
          locked: false,
          groupIds: [],
          frameId: null,
          index: null,
          version: 1,
          versionNonce: 11,
        },
      ],
    },
  ],
});

async function openFile(page: Page, filePath: string) {
  await page.evaluate((p) => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (
          path: string,
          content: string,
          title: string,
        ) => void;
      }
    ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
  }, filePath);
  await page.waitForTimeout(300);
}

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(500);
}

/** 打开素材库侧栏（默认侧栏触发按钮）。 */
async function openLibrarySidebar(page: Page) {
  const trigger = page.locator(".default-sidebar-trigger");
  await expect(trigger).toHaveCount(1);
  await trigger.click();
  await expect(page.locator(".library-menu-browse-button")).toHaveCount(1);
}

/** 当前 store 里 browser 页签的路径列表。 */
function browserTabs(page: Page) {
  return page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { fileKind: string; path: string }>;
          };
        };
      }
    ).__biaoyue_store__;
    return Object.values(store.getState().tabs)
      .filter((t) => t.fileKind === "browser")
      .map((t) => t.path);
  });
}

test("编辑态跨页签保持：切到素材库浏览器页签再切回仍是编辑态", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/keep-edit.excalidraw");
  await enterEdit(page);

  // 画一个矩形（未保存改动），用于验证切页签后内容不丢。
  const canvas = page.locator(".excalidraw canvas.interactive").first();
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.75, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(500);

  // 打开素材库 → 应用内新建浏览器页签。
  await openLibrarySidebar(page);
  const browse = page.locator(".library-menu-browse-button");
  const before = await browserTabs(page);
  await browse.click();
  await expect
    .poll(async () => (await browserTabs(page)).length)
    .toBe(before.length + 1);

  // 切回白板页签：仍在编辑态（工具条在，非只读预览）。
  await page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { path: string | null }>;
            switchTab: (id: string) => void;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const board = Object.values(store.tabs).find(
      (t) => t.path === "/Users/test/keep-edit.excalidraw",
    );
    if (board) store.switchTab(board.id);
  });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);
  await expect(
    page.locator(".excalidraw canvas.interactive").first(),
  ).toBeVisible();

  // 未保存改动不丢：保存后落盘内容含新增矩形（元素数 ≥ 2）。
  await page.getByTestId("excalidraw-save").click();
  await expect
    .poll(async () => {
      const calls = await page.evaluate(
        () =>
          (window as unknown as {
            __biaoyue_excalidraw_save_calls__?: { content: string }[];
          }).__biaoyue_excalidraw_save_calls__ ?? [],
      );
      if (calls.length === 0) return 0;
      const last = calls[calls.length - 1];
      try {
        const parsed = JSON.parse(last.content) as {
          elements?: unknown[];
        };
        return parsed.elements?.length ?? 0;
      } catch {
        return 0;
      }
    })
    .toBeGreaterThanOrEqual(2);
});

test("addLibrary 深链拦截导入到当前编辑器（不加载副本页）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/addlib.excalidraw");
  await enterEdit(page);
  await openLibrarySidebar(page);

  // 拦截前素材库条目数 = 0。
  await expect(page.locator(".library-unit")).toHaveCount(0);

  // 打开素材库页签（addLibrary 桥消息需经由浏览器页签到达主 webview）。
  const browse = page.locator(".library-menu-browse-button");
  await browse.click();
  await expect
    .poll(async () => (await browserTabs(page)).length)
    .toBeGreaterThan(0);
  const tabId = await page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { fileKind: string; path: string }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const browser = Object.values(store.tabs).find(
      (t) => t.fileKind === "browser",
    );
    return browser?.id ?? "";
  });
  // 素材库 URL 指向测试用的本地 http 可达地址：直接用 data URL 不可行（官方
  // fetch 走 http），改用 page.route 拦截该 URL 返回库 JSON。
  const libUrl = "https://example.com/test.excalidrawlib";
  await page.route(libUrl, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: LIBRARY_JSON,
    });
  });

  await page.evaluate(
    ([id, url]) => {
      (
        window as unknown as {
          __mock_emit__: (event: string, payload: unknown) => void;
        }
      ).__mock_emit__("browser://bridge", {
        tabId: id,
        type: "addLibrary",
        payload: { libraryUrl: url, idToken: null },
      });
    },
    [tabId, libUrl],
  );

  // 浏览器页签激活期间编辑器未挂载（PaneBody 只渲染 BrowserView），导入请求
  // 暂存 store；切回白板页签时编辑器挂载并消费，素材库条目出现。
  await page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { path: string | null }>;
            switchTab: (id: string) => void;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const board = Object.values(store.tabs).find(
      (t) => t.path === "/Users/test/addlib.excalidraw",
    );
    if (board) store.switchTab(board.id);
  });

  // 素材库条目 +1（官方 updateLibrary 导入成功）。
  await expect(page.locator(".library-unit")).toHaveCount(1, {
    timeout: 15000,
  });
  // 未新建本应用副本页（浏览器页签数不因 addLibrary 增加）。
  const tabs = await browserTabs(page);
  expect(tabs.some((p) => p.includes("example.com/test.excalidrawlib"))).toBe(
    false,
  );
});

test("「...」菜单打开/导入接系统本地文件选择并导入 .excalidrawlib", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/local-lib.excalidraw");
  await enterEdit(page);
  await openLibrarySidebar(page);

  // 注入本地素材库文件内容 + 系统文件选择返回该路径。
  const libPath = "/Users/test/assets/test.excalidrawlib";
  await page.evaluate(
    ([p, text]) => {
      const w = window as unknown as Record<string, unknown>;
      (w as { __biaoyue_disk_contents__: Record<string, string> }).__biaoyue_disk_contents__ =
        { [p]: text };
      (w as { __tauri_dialog_stub__: string }).__tauri_dialog_stub__ = p;
    },
    [libPath, LIBRARY_JSON],
  );

  // 打开「...」菜单 → 点「打开」（官方 lib-dropdown--load）。
  const dots = page.locator(
    '.library-menu-dropdown-container [data-testid="dropdown-menu-button"]',
  );
  await expect(dots).toHaveCount(1);
  await dots.click();
  const load = page.getByTestId("lib-dropdown--load");
  await expect(load).toHaveCount(1);
  await load.click();

  // 系统文件选择被调用（dialog open 桩记调用参数）。
  await expect
    .poll(async () => {
      return page.evaluate(
        () =>
          (window as unknown as { __biaoyue_dialog_calls__?: unknown[] })
            .__biaoyue_dialog_calls__?.length ?? 0,
      );
    })
    .toBeGreaterThan(0);

  // 导入成功：素材库条目 +1，无错误提示。
  await expect(page.locator(".library-unit")).toHaveCount(1, {
    timeout: 15000,
  });
  await expect(page.getByTestId("excalidraw-editor-alert")).toHaveCount(0);
  const hostText = await page
    .getByTestId("excalidraw-editor-host")
    .innerText();
  expect(hostText).not.toContain("无法加载素材库");
});
