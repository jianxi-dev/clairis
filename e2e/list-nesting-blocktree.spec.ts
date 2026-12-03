import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

async function openDoc(page: Page, path: string, body: string): Promise<void> {
  await page.evaluate(
    ({ p, b }) => {
      const store = (window as unknown as Record<string, any>)
        .__biaoyue_store__;
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        p,
        b,
        p.split("/").pop(),
      );
      store.getState().setEditorMode("edit");
    },
    { p: path, b: body },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function setMode(page: Page, mode: string): Promise<void> {
  await page.evaluate((m) => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode(m);
  }, mode);
}

async function storeContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const state = store.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
}

/** 点第 n 行末尾，把光标放到该行行尾。 */
async function clickLineEnd(page: Page, index: number): Promise<void> {
  const line = page.locator(".cm-content .cm-line").nth(index);
  const box = (await line.boundingBox())!;
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
}

/** 编辑态列表行的深度类（cm-list-depth-N）与左内边距。 */
async function editListDepths(
  page: Page,
): Promise<Array<{ depthClass: string; padding: number }>> {
  return page.locator(".cm-content .cm-line.cm-list").evaluateAll((els) =>
    els.map((el) => {
      const cls = Array.from(el.classList)
        .find((c) => c.startsWith("cm-list-depth-"))
        ?.replace("cm-list-depth-", "");
      return {
        depthClass: cls ?? "0",
        padding: parseFloat(getComputedStyle(el).paddingInlineStart),
      };
    }),
  );
}

/** 预览态嵌套列表的层数（.preview-content li > ul/ol 的嵌套深度）。 */
async function previewNestedListCount(page: Page): Promise<number> {
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  return page
    .locator(".preview-content li > ul, .preview-content li > ol")
    .count();
}

test("深层嵌套：编辑态深度类随深度递增，且与预览嵌套层数一致", async ({
  page,
}) => {
  const doc = [
    "- 一层",
    "  - 二层",
    "    - 三层",
    "      - 四层",
    "        - 五层",
    "          - 六层",
    "",
  ].join("\n");
  await openDoc(page, "/tmp/list-nesting-depth.md", doc);

  const depths = await editListDepths(page);
  // 6 行列表，深度类 0..5（顶层无类）。
  expect(depths).toHaveLength(6);
  expect(depths.map((d) => d.depthClass)).toEqual([
    "0",
    "1",
    "2",
    "3",
    "4",
    "5",
  ]);
  // 每层严格递增（1.5em 起步，每层 +1.5em）。
  for (let i = 1; i < depths.length; i += 1) {
    expect(depths[i]!.padding).toBeGreaterThan(depths[i - 1]!.padding);
  }

  // 预览态：六层列表有 5 层嵌套 ul。
  await setMode(page, "preview");
  expect(await previewNestedListCount(page)).toBe(5);
});

test("有序编号：中间插入新项后显示 1/2/3，源码字面量一致", async ({ page }) => {
  await openDoc(page, "/tmp/list-nesting-ordered.md", "1. 甲\n2. 乙\n");

  // 光标移到第一行末尾，回车插入新项。
  await clickLineEnd(page, 0);
  await page.keyboard.press("Enter");
  await page.keyboard.type("新项");

  await expect.poll(() => storeContent(page)).toBe("1. 甲\n2. 新项\n3. 乙\n");

  // 编辑态序号 widget 显示 1/2/3。
  const markers = await page
    .locator(".cm-content .cm-list-ordered .cm-list-marker")
    .evaluateAll((els) => els.map((el) => el.textContent));
  expect(markers).toEqual(["1. ", "2. ", "3. "]);

  // 预览态编号一致（ol 的 marker 由浏览器画，取 li 文本）。
  await setMode(page, "preview");
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  const previewItems = await page
    .locator(".preview-content ol > li")
    .evaluateAll((els) => els.map((el) => el.textContent));
  expect(previewItems).toEqual(["甲", "新项", "乙"]);
});

test("空项回车三态：有子项退一层，无子项退出列表", async ({ page }) => {
  await openDoc(page, "/tmp/list-nesting-empty.md", "  - \n    - 孙\n- 兄弟\n");

  // 光标在空项行（"  - "）末尾，回车 → 退一层。
  await clickLineEnd(page, 0);
  await page.keyboard.press("Enter");
  await expect.poll(() => storeContent(page)).toBe("- \n    - 孙\n- 兄弟\n");

  // 光标在退一层后的空项（"- "）末尾，再回车 → 退出列表。
  await clickLineEnd(page, 0);
  await page.keyboard.press("Enter");
  await expect.poll(() => storeContent(page)).toBe("\n    - 孙\n- 兄弟\n");
});
