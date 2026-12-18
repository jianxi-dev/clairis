// #2832 转换手柄统一与块顶部对齐：标题/标注/表格手柄顶缘 ≈ 块顶缘（≤2px）。
// 计算样式断言（DOM 真值）；图片/视频手柄 E-17 锚点由 media-handle-841 防退化覆盖。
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
  "# 一级标题行",
  "",
  "> [!NOTE] 标注标题",
  "> 标注正文内容",
  "",
  "| 列甲 | 列乙 |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  "普通段落收尾",
].join("\n");

async function openDoc(page: Page): Promise<void> {
  await page.evaluate(
    ([d]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        }
      ).__biaoyue_openFile__("/Users/test/align.md", d, "align.md");
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("edit");
    },
    [DOC],
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

/**
 * 悬停 lineIndex 行的左召唤区，等手柄可见，量测「手柄顶缘 − 块顶缘」。
 * blockSelector 为 null 时以悬停行盒自身为块顶参照（标题/段落）。
 */
async function measureHandleTop(
  page: Page,
  lineIndex: number,
  blockSelector: string | null,
): Promise<number> {
  const line = page.locator(".cm-line").nth(lineIndex);
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 2, box.y + 4);
  const handle = page.locator(
    '[data-testid="block-handle"].cm-block-handle-visible',
  );
  await expect(handle).toHaveCount(1, { timeout: 5000 });
  const diff = await page.evaluate(
    ([sel, idx]) => {
      const h = document.querySelector(
        '[data-testid="block-handle"].cm-block-handle-visible',
      );
      const b =
        sel === null
          ? ((document.querySelectorAll(".cm-line")[
              idx as number
            ] as HTMLElement) ?? null)
          : (document.querySelector(sel as string) as HTMLElement | null);
      if (!h || !b) return null;
      return h.getBoundingClientRect().top - b.getBoundingClientRect().top;
    },
    [blockSelector, lineIndex],
  );
  // 移出重置，避免下一块的召唤残留
  await page.mouse.move(600, 60);
  await page
    .locator('[data-testid="block-handle"].cm-block-handle-visible')
    .waitFor({ state: "detached", timeout: 3000 })
    .catch(() => undefined);
  if (diff === null) throw new Error(`量测失败: ${blockSelector ?? "line"}`);
  return diff;
}

test("标题/标注/表格手柄与块顶部对齐（≤2px）", async ({ page }) => {
  await boot(page);
  await openDoc(page);

  // 标题行：块顶 = 行盒顶（标题手柄默认分支本就顶对齐）
  const titleDiff = await measureHandleTop(page, 0, null);
  expect(Math.abs(titleDiff)).toBeLessThanOrEqual(2);

  // 标注块：块顶 = .cm-callout 卡片顶
  const calloutDiff = await measureHandleTop(page, 2, ".cm-callout");
  expect(Math.abs(calloutDiff)).toBeLessThanOrEqual(2);

  // 表格：块顶 = .cm-table-wrap 顶
  const tableDiff = await measureHandleTop(page, 5, ".cm-table-wrap");
  expect(Math.abs(tableDiff)).toBeLessThanOrEqual(2);
});
