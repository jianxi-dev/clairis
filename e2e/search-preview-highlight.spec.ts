import { test, expect, type Page } from "@playwright/test";

/**
 * 预览态正文命中持久高亮（#2025 / batch27 C.1 / design D5）真实浏览器用例。
 *
 * 走 e2e/mocks/tauri-mock.js：`__biaoyue_openFile__` 注入文档，
 * `__biaoyue_store__` 切模式。断言落到 `.preview-content` 内 `mark.cm-search-hit`
 * 节点数与计算底色，不停留在「元素存在」。
 *
 * 范围：只覆盖预览态（HTML 渲染）。编辑态 / 源码态高亮由
 * search-body-highlight.spec.ts 覆盖；表格内命中由 search-table-hit.spec.ts 覆盖。
 */

const DOC = [
  "# 标题",
  "",
  "正文命中一",
  "",
  "正文命中二",
  "",
  "结尾命中",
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
    ).__biaoyue_openFile__("/Users/test/preview-hit.md", c, "preview-hit.md");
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

/** 预览正文内命中标记节点数。 */
async function previewHitCount(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document.querySelectorAll(".preview-content mark.cm-search-hit").length,
  );
}

/** 预览正文内首个命中标记的计算底色（无节点时 null）。 */
async function previewHitBackground(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(
      ".preview-content mark.cm-search-hit",
    );
    return el ? getComputedStyle(el).backgroundColor : null;
  });
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page, DOC);
  await setMode(page, "preview");
});

test("#2025 预览态：⌘F 输入重复词后正文全部命中持久高亮，改查询即更新", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await expect(input).toBeFocused();

  await input.fill("命中");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "3 处",
  );

  // 预览正文 3 处命中全部高亮，底色非透明（真实可见）。
  await expect.poll(async () => previewHitCount(page)).toBe(3);
  expect(await previewHitBackground(page)).not.toBe("rgba(0, 0, 0, 0)");

  // 改查询：旧标记移除、新标记出现。
  await input.fill("正文");
  await expect(page.locator('[data-testid="search-float-count"]')).toHaveText(
    "2 处",
  );
  await expect.poll(async () => previewHitCount(page)).toBe(2);

  // 清空查询 → 标记归 0。
  await page.locator('[data-testid="search-float-clear"]').click();
  await expect.poll(async () => previewHitCount(page)).toBe(0);
});

test("#2025 预览态：关闭浮窗后标记归 0，切到编辑态不残留预览标记", async ({
  page,
}) => {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await input.fill("命中");
  await expect.poll(async () => previewHitCount(page)).toBe(3);

  // Esc 关闭浮窗 → 预览标记清除。
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="search-float"]')).toBeHidden();
  await expect.poll(async () => previewHitCount(page)).toBe(0);

  // 切到编辑态：预览标记已移除，编辑态按自身状态渲染（无查询 → 0）。
  await setMode(page, "edit");
  await expect(page.locator(".cm-editor-container")).toBeVisible();
  await expect.poll(async () => previewHitCount(page)).toBe(0);
  await expect(page.locator(".cm-search-hit")).toHaveCount(0);

  // 编辑态重新搜索：编辑态装饰正常渲染，预览态无残留。
  await page.keyboard.press("Meta+f");
  await input.fill("命中");
  await expect(page.locator(".cm-search-hit")).toHaveCount(3);
  await expect.poll(async () => previewHitCount(page)).toBe(0);
});

test("#2025 预览态：重开清词后标记归 0，再输入恢复", async ({ page }) => {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await input.fill("命中");
  await expect.poll(async () => previewHitCount(page)).toBe(3);

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="search-float"]')).toBeHidden();
  await expect.poll(async () => previewHitCount(page)).toBe(0);

  // ⌘F 重开：关键词清空 → 预览标记 0。
  await page.keyboard.press("Meta+f");
  await expect(input).toHaveValue("");
  await expect.poll(async () => previewHitCount(page)).toBe(0);

  // 再输入：标记恢复。
  await input.fill("命中");
  await expect.poll(async () => previewHitCount(page)).toBe(3);
});
