import { test, expect, type Page } from "@playwright/test";
import { revealStatusBar } from "./helpers/ui-probe";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__?.getState?.().setScene("workspace");
  });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await revealStatusBar(page);
}

async function openDoc(
  page: Page,
  path: string,
  content: string,
): Promise<void> {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(p, c, p.split("/").pop());
    },
    [path, content],
  );
}

test("状态栏左侧读出当前页签的行数 / 字数 / 进度 / 宽度", async ({ page }) => {
  await boot(page);
  await openDoc(page, "/tmp/sb/a.md", "# 标题\n\n正文内容");

  const bar = page.getByTestId("status-bar");
  await expect(bar.getByTestId("status-lines")).toHaveText("行 3");
  await expect(bar.getByTestId("status-words")).toHaveText("6 字");
  await expect(bar.getByTestId("status-progress")).toHaveText("0%");
  await expect(bar.getByTestId("status-width")).toHaveText("1080px");
});

test("状态栏右侧六入口顺序为 主页 / 自动布局 / 网格 / AI / 主题 / 沉浸", async ({
  page,
}) => {
  await boot(page);
  const order = await page.getByTestId("status-bar").evaluate((el) => {
    const ids = [
      "home-entry",
      "auto-layout-entry",
      "grid-entry",
      "ai-entry",
      "theme-entry",
      "immersive-entry",
    ];
    return ids.filter((id) => el.querySelector(`[data-testid="${id}"]`));
  });
  expect(order).toEqual([
    "home-entry",
    "auto-layout-entry",
    "grid-entry",
    "ai-entry",
    "theme-entry",
    "immersive-entry",
  ]);
  // 宽度控件在六入口之前，不参与入口顺序。
  const widthBeforeHome = await page
    .getByTestId("status-bar")
    .evaluate((el) => {
      const width = el.querySelector('[data-testid="status-width"]');
      const home = el.querySelector('[data-testid="home-entry"]');
      return (
        !!width &&
        !!home &&
        !!(
          width.compareDocumentPosition(home) & Node.DOCUMENT_POSITION_FOLLOWING
        )
      );
    });
  expect(widthBeforeHome).toBe(true);
});

test("禅模式入口文案统一：title / aria-label / 图标 label（#1138 A-2.1–A-2.3）", async ({
  page,
}) => {
  await boot(page);
  const entry = page.getByTestId("immersive-entry");
  await expect(entry).toHaveAttribute("title", "禅模式（⌘⇧F）");
  await expect(entry).toHaveAttribute("aria-label", "禅模式");

  // 图标 label 的唯一消费面是设置 → 外观 → 图标抽屉
  await page.keyboard.press("ControlOrMeta+,");
  const immersiveEntry = page.locator('[data-icon-entry="immersive"]');
  await expect(immersiveEntry).toContainText("禅模式");
});

test("点击状态栏沉浸入口进入沉浸模式，状态栏自动隐藏、底部热区出现", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, "/tmp/sb/a.md", "# 标题\n\n正文内容");

  const entry = page.getByTestId("immersive-entry");
  await expect(entry).toHaveAttribute("aria-pressed", "false");
  await entry.click();

  const readingMode = await page.evaluate(() => {
    const s = (
      window as unknown as {
        __biaoyue_store__: { getState: () => { readingMode: boolean } };
      }
    ).__biaoyue_store__.getState();
    return s.readingMode;
  });
  expect(readingMode).toBe(true);

  // 规格 application-shell:339：沉浸态状态栏自动隐藏（不占位），底部热区接管。
  // 临时显现的条体在指针移出后收起，沉浸态不保留悬浮层。
  await page.mouse.move(400, 200);
  await expect(page.getByTestId("status-bar")).toHaveCount(0);
  await expect(page.getByTestId("status-hotzone")).toHaveCount(1);

  // 页签条同时收拢为 0（顶栏让位给正文）。
  await expect
    .poll(() =>
      page
        .locator('[data-testid="pane-header"]')
        .first()
        .evaluate((el) => Math.round(el.getBoundingClientRect().height)),
    )
    .toBe(0);
});
