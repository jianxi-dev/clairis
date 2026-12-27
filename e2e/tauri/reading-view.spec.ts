import { test, expect } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const LONG_DOC =
  "# 阅读测试\n\n" +
  Array.from(
    { length: 60 },
    (_, i) => `第 ${i + 1} 段内容，用于产生可滚动的高度，验证墨线与位置恢复。`,
  ).join("\n\n");

async function openFile(
  page: import("@playwright/test").Page,
  path: string,
  content: string,
) {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, c, p.split("/").pop() ?? p);
    },
    [path, content],
  );
  await page.waitForTimeout(300);
}

test("阅读模式：墨线随模式与沉浸态显隐", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/阅读.md", LONG_DOC);

  // 预览模式：墨线显示
  await expect(page.locator(".reading-ink")).toHaveCount(1);

  // 编辑模式：墨线隐藏
  await page.evaluate(() => {
    const store = (window as unknown as Record<string, unknown>)
      .__biaoyue_store__ as {
      getState: () => { setEditorMode: (m: string) => void };
    };
    store.getState().setEditorMode("edit");
  });
  await page.waitForTimeout(200);
  await expect(page.locator(".reading-ink")).toHaveCount(0);

  // 切回预览：墨线恢复
  await page.evaluate(() => {
    const store = (window as unknown as Record<string, unknown>)
      .__biaoyue_store__ as {
      getState: () => { setEditorMode: (m: string) => void };
    };
    store.getState().setEditorMode("preview");
  });
  await page.waitForTimeout(200);
  await expect(page.locator(".reading-ink")).toHaveCount(1);

  // Cmd+Shift+F 进入沉浸：页签条高度收拢为 0、墨线隐藏
  await page.keyboard.press("Meta+Shift+F");
  await page.waitForTimeout(500);
  await expect(page.locator(".reading-ink")).toHaveCount(0);
  const hiddenHeight = await page.evaluate(() => {
    const header = document.querySelector('[data-testid="pane-header"]');
    return header ? Math.round(header.getBoundingClientRect().height) : -1;
  });
  expect(hiddenHeight).toBe(0);

  // 沉浸态页签条按栏独立：指针进入该栏顶部 16px 热区才浮出（application-shell:341）
  const hotzone = page.locator('[data-testid="pane-tab-hotzone"]').first();
  const hz = (await hotzone.boundingBox())!;
  await page.mouse.move(hz.x + hz.width / 2, hz.y + hz.height / 2);
  await expect(page.locator('[data-immersive-peek="true"]')).toHaveCount(1);
  // 浮层展开后页签条恢复可见高度
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const header = document.querySelector(
          '[data-immersive-peek="true"] [data-testid="pane-header"]',
        );
        return header ? Math.round(header.getBoundingClientRect().height) : -1;
      }),
    )
    .toBeGreaterThan(0);
  // 挂载期定时器不得误收用户显式唤出的悬浮条（#343）
  await page.waitForTimeout(2500);
  await expect(page.locator('[data-immersive-peek="true"]')).toHaveCount(1);
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const header = document.querySelector(
          '[data-immersive-peek="true"] [data-testid="pane-header"]',
        );
        return header ? Math.round(header.getBoundingClientRect().height) : -1;
      }),
    )
    .toBeGreaterThan(0);

  // Esc 退出沉浸：墨线恢复
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  await expect(page.locator(".reading-ink")).toHaveCount(1);
});

test("阅读模式：滚动位置在关闭后重开时恢复", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/进度.md", LONG_DOC);

  // 用真实输入滚到中部：程序设 scrollTop + 派发 scroll 只写 store 缓存，没走
  // 用户滚动路径，重开时恢复不到（见 #1598 批次 3 机制说明）。键盘比滚轮确定。
  const scroller = page.locator("[style*='overflow: auto']");
  await scroller.click({ position: { x: 100, y: 100 } });
  for (let i = 0; i < 6; i++) await page.keyboard.press("Space");
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const s = (window as unknown as Record<string, any>).__biaoyue_store__;
        return s.getState().scrollPositions["/Users/test/进度.md"]?.scrollPos;
      }),
    )
    .toBeGreaterThan(300);

  // 关闭 tab（captureScrollNow 立即写入）
  const tabInfo = await page.evaluate(() => {
    const store = (window as unknown as Record<string, unknown>)
      .__biaoyue_store__ as {
      getState: () => {
        activeTabId: string | null;
        closeTab: (id: string) => void;
      };
    };
    const s = store.getState();
    const id = s.activeTabId;
    if (id) s.closeTab(id);
    return id;
  });
  expect(tabInfo).toBeTruthy();

  // 重开同一文件：位置恢复（#3205 起恢复走 restoreScrollWhenReady，等容器
  // 高度落定后异步落位，轮询到恢复完成）。
  await openFile(page, "/Users/test/进度.md", LONG_DOC);
  await expect
    .poll(async () => {
      return page.evaluate(() => {
        const container = document.querySelector(
          "[style*='overflow: auto']",
        ) as HTMLElement | null;
        return container ? container.scrollTop : -1;
      });
    })
    .toBeGreaterThan(300);
});
