// #2838 撤销/重做事务不触发选区工具条（MD 胶囊 + HTML/代码横向工具条），
// 且撤销后工具条节点严格为 0，正常指针拖选/键盘选区仍弹出。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const OUT = path.join(process.cwd(), ".artifacts", "2838", "screens");

const MD_DOC = ["# 标题", "", "第一段正文", "", "第二段正文", ""].join("\n");
const HTML_DOC = [
  "<!DOCTYPE html><html><body>",
  "<h1>标题</h1>",
  "<p>段落正文</p>",
  "</body></html>",
].join("\n");

async function boot(
  page: Page,
  file: string,
  doc: string,
  mode: "edit" | "source",
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ({ path, content, targetMode }) => {
      const w = window as unknown as Record<string, any>;
      w.__biaoyue_openFile__(path, content, path.split("/").pop());
      w.__biaoyue_store__.getState().setEditorMode(targetMode);
      w.__biaoyue_editor_store__
        .getState()
        .setConfig({ selectionToolbar: "capsule" });
    },
    { path: file, content: doc, targetMode: mode },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

function docContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string;
            tabs: Record<string, { content?: string } | undefined>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    return st.tabs[st.activeTabId]?.content ?? "";
  });
}

function selectionText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const view = (
      window as unknown as {
        __biaoyue_editor_ref__?: {
          getActiveEditorView: () => {
            state: {
              doc: { sliceString: (from: number, to: number) => string };
              selection: { main: { from: number; to: number } };
            };
          } | null;
        };
      }
    ).__biaoyue_editor_ref__?.getActiveEditorView();
    const sel = view?.state.selection.main;
    return view && sel ? view.state.doc.sliceString(sel.from, sel.to) : "";
  });
}

async function selectLine(page: Page, text: string): Promise<void> {
  await page.locator(".cm-line").filter({ hasText: text }).click({
    clickCount: 3,
  });
}

async function pointerDragSelect(page: Page, lineText: string): Promise<void> {
  const line = page.locator(".cm-line").filter({ hasText: lineText });
  const box = (await line.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 4, y);
  await page.mouse.down();
  await page.mouse.move(box.x + Math.min(box.width - 4, 120), y, {
    steps: 8,
  });
  await page.mouse.up();
}

test("MD 撤销/重做后工具条节点严格为 0，正常指针拖选/键盘选区仍弹出", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  await boot(page, "/tmp/undo-toolbar-2838.md", MD_DOC, "edit");
  const capsule = page.locator('[data-testid="selection-capsule"]');

  // 在非空选区上打字：历史事务保留该选区作为撤销恢复选区。
  await selectLine(page, "第一段正文");
  await expect(capsule).toBeVisible({ timeout: 3000 });
  expect(await selectionText(page)).toContain("第一段正文");
  await page.keyboard.type("改");
  await expect.poll(() => docContent(page)).toContain("改");
  await expect(capsule).toHaveCount(0);

  // 另选一段让工具条可见，随后撤销：旧工具条也必须消失且不重弹。
  await selectLine(page, "第二段正文");
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await page.screenshot({ path: path.join(OUT, "1-md-before-undo.png") });
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => selectionText(page)).toContain("第一段正文");
  await page.waitForTimeout(300);
  await expect(capsule).toHaveCount(0);
  await expect(page.locator('[data-testid="selection-roulette"]')).toHaveCount(
    0,
  );
  await expect(page.locator(".cm-floating-toolbar")).toHaveCount(0);
  await page.screenshot({ path: path.join(OUT, "2-md-after-undo.png") });

  // redo 同样不弹。
  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect.poll(() => docContent(page)).toContain("改");
  await page.waitForTimeout(300);
  await expect(capsule).toHaveCount(0);
  await expect(page.locator('[data-testid="selection-roulette"]')).toHaveCount(
    0,
  );
  await page.screenshot({ path: path.join(OUT, "3-md-after-redo.png") });

  // 正常指针拖选仍弹出。
  await pointerDragSelect(page, "第二段正文");
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await page.screenshot({ path: path.join(OUT, "4-md-pointer-selection.png") });

  // 正常键盘选区仍弹出。
  const lineBox = (await page
    .locator(".cm-line")
    .filter({ hasText: "第二段正文" })
    .boundingBox())!;
  await page.mouse.click(lineBox.x + 4, lineBox.y + lineBox.height / 2);
  await expect(capsule).toHaveCount(0);
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await page.screenshot({
    path: path.join(OUT, "5-md-keyboard-selection.png"),
  });
});

test("HTML 横向工具条撤销/重做后节点严格为 0，正常选区仍弹出", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  await boot(page, "/tmp/undo-toolbar-2838.html", HTML_DOC, "source");
  const bar = page.locator(".cm-floating-toolbar");

  await selectLine(page, "标题");
  await expect(bar).toBeVisible({ timeout: 3000 });
  expect(await selectionText(page)).toContain("标题");
  await page.keyboard.type("改");
  await expect.poll(() => docContent(page)).toContain("改");
  await expect(bar).toHaveCount(0);

  await selectLine(page, "</body></html>");
  await expect(bar).toBeVisible({ timeout: 3000 });
  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(() => selectionText(page)).toContain("标题");
  await page.waitForTimeout(300);
  await expect(bar).toHaveCount(0);
  await page.screenshot({ path: path.join(OUT, "6-html-after-undo.png") });

  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect.poll(() => docContent(page)).toContain("改");
  await page.waitForTimeout(300);
  await expect(bar).toHaveCount(0);

  await pointerDragSelect(page, "段落正文");
  await expect(bar).toBeVisible({ timeout: 3000 });
  await page.screenshot({
    path: path.join(OUT, "7-html-pointer-selection.png"),
  });

  const lineBox = (await page
    .locator(".cm-line")
    .filter({ hasText: "段落正文" })
    .boundingBox())!;
  await page.mouse.click(lineBox.x + 4, lineBox.y + lineBox.height / 2);
  await expect(bar).toHaveCount(0);
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await expect(bar).toBeVisible({ timeout: 3000 });
});
