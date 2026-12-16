import { test, expect, type Page } from "@playwright/test";

/**
 * #2726 取证：表格上方空行的各种删除手势不得让 `<!-- table-widths: … -->`
 * 注释行失去独占一行（否则源码裸露）。
 *
 * 用真实键盘事件驱动（page.keyboard），覆盖：
 * - 空行行首 Backspace（单次 / 连按）
 * - 注释行行首 Backspace（并上行）
 * - 选中注释行删除
 * - 上段末尾 Delete
 * - 选中含注释的跨行区间删除
 *
 * 表格自身重写（列宽拖拽 / 增删列）必须仍放行——由表格 e2e 既有用例覆盖。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const COMMENT = "<!-- table-widths: 40,35,25 -->";
const TABLE = ["| A | B | C |", "| --- | --- | --- |", "| 1 | 2 | 3 |"].join(
  "\n",
);

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

async function openDoc(page: Page, content: string) {
  await page.evaluate(
    (c) => {
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        "/tmp/table-widths-2726.md",
        c,
        "table-widths-2726.md",
      );
    },
    content,
  );
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit")
    await modeBtn.click();
  const editor = page.locator(".cm-content");
  await editor.waitFor({ state: "visible", timeout: 10000 });
  return editor;
}

async function readSource(page: Page): string {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
}

/** 直接把光标设到文档偏移 at（绕过坐标点击，取证只关心事务路径）。 */
async function setCursor(page: Page, at: number): Promise<void> {
  await page.evaluate((p) => {
    const ref = (window as unknown as Record<string, any>)
      .__biaoyue_editor_ref__;
    const view = ref.getActiveEditorView();
    view.dispatch({ selection: { anchor: p } });
    view.focus();
  }, at);
}

async function setSelection(page: Page, anchor: number, head: number) {
  await page.evaluate(
    ({ a, h }) => {
      const ref = (window as unknown as Record<string, any>)
        .__biaoyue_editor_ref__;
      const view = ref.getActiveEditorView();
      view.dispatch({ selection: { anchor: a, head: h } });
      view.focus();
    },
    { a: anchor, h: head },
  );
}

/** 文档第 lineIndex 行（0 基）的行首偏移。 */
async function lineStart(page: Page, lineIndex: number): Promise<number> {
  return page.evaluate((idx) => {
    const ref = (window as unknown as Record<string, any>)
      .__biaoyue_editor_ref__;
    const view = ref.getActiveEditorView();
    return view.state.doc.line(idx + 1).from;
  }, lineIndex);
}

test("空行行首 Backspace：注释行保持独占", async ({ page }) => {
  const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  await setCursor(page, await lineStart(page, 1));
  await page.keyboard.press("Backspace");
  const after = await readSource(page);
  expect(after.split("\n")).toContain(COMMENT);
});

test("表格上方两个空行：逐行删除都生效（#2726 回归）", async ({ page }) => {
  const doc = `# 标题\n\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  await setCursor(page, await lineStart(page, 2));
  await page.keyboard.press("Backspace");
  const first = await readSource(page);
  expect(first).toBe(`# 标题\n\n${COMMENT}\n\n${TABLE}`);
  await setCursor(page, await lineStart(page, 1));
  await page.keyboard.press("Backspace");
  const second = await readSource(page);
  expect(second).toBe(`# 标题\n${COMMENT}\n\n${TABLE}`);
  expect(second.split("\n")).toContain(COMMENT);
});

test("表格上方三个空行：紧邻注释的空行也能删掉（#2726 回归）", async ({
  page,
}) => {
  const doc = `# 标题\n\n\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  await setCursor(page, await lineStart(page, 3));
  await page.keyboard.press("Backspace");
  const after = await readSource(page);
  expect(after).toBe(`# 标题\n\n\n${COMMENT}\n\n${TABLE}`);
  expect(after.split("\n")).toContain(COMMENT);
});

test("连按 Backspace 到注释行首：注释不被并入标题", async ({ page }) => {
  const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  await setCursor(page, await lineStart(page, 1));
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  const after = await readSource(page);
  expect(after.split("\n")).toContain(COMMENT);
  expect(after).not.toContain(`标题${COMMENT}`);
});

test("注释行行首 Backspace：注释不被合并", async ({ page }) => {
  const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  await setCursor(page, await lineStart(page, 2));
  await page.keyboard.press("Backspace");
  const after = await readSource(page);
  expect(after.split("\n")).toContain(COMMENT);
});

test("选中注释行删除：注释不被删掉", async ({ page }) => {
  const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  const start = doc.indexOf("<!--");
  const end = doc.indexOf("-->", start) + 3;
  await setSelection(page, start, end);
  await page.keyboard.press("Backspace");
  const after = await readSource(page);
  expect(after.split("\n")).toContain(COMMENT);
});

test("上段末尾 Delete：注释不被合并", async ({ page }) => {
  const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  await setCursor(page, doc.indexOf("\n\n<!--") + 1);
  await page.keyboard.press("Delete");
  const after = await readSource(page);
  expect(after.split("\n")).toContain(COMMENT);
});

test("表格上方两个空行：逐行 Delete 都生效（#2726 第四轮回归）", async ({
  page,
}) => {
  const doc = `# 标题\n\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  await setCursor(page, await lineStart(page, 2));
  await page.keyboard.press("Delete");
  const first = await readSource(page);
  expect(first).toBe(`# 标题\n\n${COMMENT}\n\n${TABLE}`);
  await setCursor(page, await lineStart(page, 1));
  await page.keyboard.press("Delete");
  const second = await readSource(page);
  expect(second).toBe(`# 标题\n${COMMENT}\n\n${TABLE}`);
  expect(second.split("\n")).toContain(COMMENT);
});

test("Delete 删紧邻注释的空行：注释保持独占", async ({ page }) => {
  const doc = `# 标题\n\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  await setCursor(page, await lineStart(page, 2));
  await page.keyboard.press("Delete");
  const after = await readSource(page);
  expect(after).toBe(`# 标题\n\n${COMMENT}\n\n${TABLE}`);
  expect(after.split("\n")).toContain(COMMENT);
});

test("选中含注释的跨行区间删除：注释不被删掉", async ({ page }) => {
  const doc = `# 标题\n\n${COMMENT}\n\n${TABLE}`;
  await openDoc(page, doc);
  const start = doc.indexOf("标题");
  const end = doc.indexOf("-->", doc.indexOf("<!--")) + 3;
  await setSelection(page, start, end);
  await page.keyboard.press("Backspace");
  const after = await readSource(page);
  expect(after.split("\n")).toContain(COMMENT);
});
