// #2833 手柄图标随块型判定修正：中汽样本场景的计算断言。
// 嵌套任务列表手柄=任务图标；空格路径视频手柄=视频图标（DOM data-icon 断言）。
import { test, expect, type Page } from "@playwright/test";

async function boot(page: Page): Promise<void> {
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

const DOC = [
  "# 标题",
  "",
  "- 外层条目",
  "",
  "  - [ ] 嵌套任务一",
  "  - [ ] 嵌套任务二",
  "",
  "![视频文件](assets/【附中英文稿】如果只能读一本书，首选这本！—— theMITmonk - 001.mp4){width=588}",
].join("\n");

async function openDoc(page: Page): Promise<void> {
  await page.evaluate(
    ([d]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        }
      ).__biaoyue_openFile__("/Users/test/icons.md", d, "icons.md");
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("edit");
    },
    [DOC],
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function expectHandleIcon(page: Page, lineIndex: number, icon: string) {
  const line = page.locator(".cm-line").nth(lineIndex);
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 4);
  const handle = page.locator(
    '[data-testid="block-handle"].cm-block-handle-visible',
  );
  await expect(handle).toHaveCount(1, { timeout: 5000 });
  await expect(
    page.locator(
      '[data-testid="block-handle"].cm-block-handle-visible .cm-block-handle-icon .cm-block-handle-icon svg[data-icon]',
    ),
  ).toHaveAttribute("data-icon", icon);
  await page.mouse.move(600, 60);
  await page
    .locator('[data-testid="block-handle"].cm-block-handle-visible')
    .waitFor({ state: "detached", timeout: 3000 })
    .catch(() => undefined);
}

test("嵌套任务手柄显示任务图标（非无序列表）", async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await expectHandleIcon(page, 4, "TodoOutlined");
});

test("空格路径视频手柄显示视频图标（非文本）", async ({ page }) => {
  await boot(page);
  await openDoc(page);
  // 视频行是文档最后一行（index 7）
  await expectHandleIcon(page, 7, "VideoOutlined");
});
