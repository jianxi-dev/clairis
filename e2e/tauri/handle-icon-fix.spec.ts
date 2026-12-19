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
  "",
  "> 引用第一行",
  "> 引用第二行",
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
      '[data-testid="block-handle"].cm-block-handle-visible .cm-block-handle-icon svg[data-icon]',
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

test("引用块手柄显示引用图标（不被内部段落行手柄覆盖）", async ({ page }) => {
  await boot(page);
  await openDoc(page);
  const card = page.locator(".cm-quote-container").first();
  await card.scrollIntoViewIfNeeded();
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 10);
  const handle = page.locator(
    '[data-testid="block-handle"].cm-block-handle-visible',
  );
  await expect(handle).toHaveCount(1, { timeout: 5000 });
  await expect(
    handle.locator(".cm-block-handle-icon svg[data-icon]"),
  ).toHaveAttribute("data-icon", "FormatQuoteOutlined");
});

// #2833 复现：引用内列表 / 围栏 / 嵌套引用曾被外层引用容器抢走手柄。
const NESTED_QUOTE_DOC = [
  "> - [ ] 引用内任务",
  "> - [ ] 引用内任务二",
  "",
  "> ```js",
  "> const a = 1;",
  "> ```",
  "",
  "> > 嵌套引用",
].join("\n");

async function openNestedQuoteDoc(page: Page): Promise<void> {
  await page.evaluate(
    ([d]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        }
      ).__biaoyue_openFile__(
        "/Users/test/nested-quote.md",
        d,
        "nested-quote.md",
      );
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("edit");
    },
    [NESTED_QUOTE_DOC],
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

test("引用内任务列表行显示列表行手柄（不被引用容器抢走）", async ({ page }) => {
  await boot(page);
  await openNestedQuoteDoc(page);
  // 引用内嵌套列表在块模型里归类为 list（任务化只作用于顶层 / 列表容器），
  // 这里锁住「命中列表行手柄而非引用容器」——图标是列表而非引用。
  await expectHandleIcon(page, 0, "DisorderListOutlined");
});

test("引用内围栏代码块显示代码图标", async ({ page }) => {
  await boot(page);
  await openNestedQuoteDoc(page);
  // 围栏块手柄与引用容器同贴卡片顶部，hover 卡片中部才落到围栏的非首行。
  const card = page.locator(".cm-quote-container").nth(1);
  await card.scrollIntoViewIfNeeded();
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + box.height / 2);
  const handle = page.locator(
    '[data-testid="block-handle"].cm-block-handle-visible',
  );
  await expect(handle).toHaveCount(1, { timeout: 5000 });
  await expect(
    handle.locator(".cm-block-handle-icon svg[data-icon]"),
  ).toHaveAttribute("data-icon", "CodeblockOutlined");
});

test("引用内嵌套引用显示引用图标", async ({ page }) => {
  await boot(page);
  await openNestedQuoteDoc(page);
  const card = page.locator(".cm-quote-container").nth(2);
  await card.scrollIntoViewIfNeeded();
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 10);
  const handle = page.locator(
    '[data-testid="block-handle"].cm-block-handle-visible',
  );
  await expect(handle).toHaveCount(1, { timeout: 5000 });
  await expect(
    handle.locator(".cm-block-handle-icon svg[data-icon]"),
  ).toHaveAttribute("data-icon", "FormatQuoteOutlined");
});
