import { test, expect, type Page } from "@playwright/test";

/**
 * 编辑态表格单元格内命中高亮（#2024 / batch27 B.2）真实浏览器用例。
 *
 * 走 e2e/mocks/tauri-mock.js：`__biaoyue_openFile__` 注入文档，
 * `__biaoyue_store__` 切模式。断言落到表格单元格内的 `.cm-search-hit`
 * 节点数，不停留在「元素存在」。
 *
 * 范围：只覆盖编辑态表格（CM6 widget 内 DOM）。正文 / 源码态高亮由
 * search-body-highlight.spec.ts 覆盖；预览态不在本票范围。
 */

const DOC = [
  "# 标题",
  "",
  "| 名称 | 描述 |",
  "| --- | --- |",
  "| 命中甲 | 普通 |",
  "| 普通 | 命中乙 |",
  "",
  "正文命中丙",
].join("\n");

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content: string): Promise<void> {
  await page.evaluate((c) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/Users/test/table-hit.md", c, "table-hit.md");
  }, content);
}

async function setMode(page: Page, mode: "preview" | "edit" | "source") {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m as "preview" | "edit" | "source");
  }, mode);
}

/** 表格单元格内的命中标记节点数。 */
async function tableHitCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document.querySelectorAll(".cm-table-cell-text .cm-search-hit").length,
  );
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page, DOC);
  await setMode(page, "edit");
});

test("#2024 编辑态：表格单元格内命中词渲染标记，节点数与命中数一致", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await expect(input).toBeFocused();

  await input.fill("命中");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "3 处",
  );

  // 表格内 2 处命中（命中甲 / 命中乙）渲染标记；正文 1 处由正文装饰渲染。
  await expect.poll(async () => tableHitCount(page)).toBe(2);
  await expect(page.locator(".cm-table-cell-text .cm-search-hit")).toHaveCount(
    2,
  );

  // 清空查询 → 表格内标记归 0。
  await page.locator('[data-testid="search-float-clear"]').click();
  await expect.poll(async () => tableHitCount(page)).toBe(0);
});

test("#2024 文档变更后：装饰重建时命中区间重算正确", async ({ page }) => {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await input.fill("命中");
  await expect.poll(async () => tableHitCount(page)).toBe(2);

  // 改查询 → 旧标记移除、新标记出现。
  await input.fill("普通");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "2 处",
  );
  await expect.poll(async () => tableHitCount(page)).toBe(2);

  // 清空 → 归 0。
  await page.locator('[data-testid="search-float-clear"]').click();
  await expect.poll(async () => tableHitCount(page)).toBe(0);
});
