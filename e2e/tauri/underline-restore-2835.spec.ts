// #2835 下划线「恢复默认」：选中带 style 属性下划线文字整对剥除；折叠光标
// 扩到所在标签对剥除；无命中不改文档且不产生 dirty。真实鼠标选区 + 键盘折叠 + 点击面板。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const OUT = path.join(process.cwd(), ".artifacts", "2835", "screens");

const OPEN_TAG =
  '<u style="text-decoration-style:dashed;text-decoration-color:#f0000e">';
const SAMPLE = `第一段正文。\n\n${OPEN_TAG}甲乙丙丁</u>尾文\n\n无下划线文字\n`;
const RESTORED = "第一段正文。\n\n甲乙丙丁尾文\n\n无下划线文字\n";

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((doc) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => {
          setScene?: (s: string) => void;
          setEditorMode?: (m: string) => void;
        };
      };
      __biaoyue_openFile__: (p: string, c: string, t: string) => void;
      __biaoyue_editor_store__?: {
        getState: () => { setConfig: (c: Record<string, unknown>) => void };
      };
    };
    w.__biaoyue_store__.getState().setScene?.("workspace");
    w.__biaoyue_openFile__("/Users/test/underline.md", doc, "underline.md");
    w.__biaoyue_store__.getState().setEditorMode?.("edit");
    w.__biaoyue_editor_store__
      ?.getState()
      .setConfig({ selectionToolbar: "capsule" });
  }, SAMPLE);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await expect(page.locator(".cm-underline")).toHaveCount(1, {
    timeout: 5000,
  });
}

async function storeState(
  page: Page,
): Promise<{ content: string; dirty: boolean }> {
  return page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string;
            tabs: Record<
              string,
              { content?: string; dirty?: boolean } | undefined
            >;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const tab = st.tabs[st.activeTabId];
    return { content: tab?.content ?? "", dirty: !!tab?.dirty };
  });
}

async function selectUnderline(page: Page): Promise<void> {
  const box = (await page.locator(".cm-underline").first().boundingBox())!;
  await page.mouse.move(box.x + 4, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 4, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await expect(page.locator('[data-testid="selection-capsule"]')).toBeVisible({
    timeout: 3000,
  });
}

async function openUnderlinePanel(page: Page) {
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await capsule.locator('.capsule-btn[data-action="format-underline"]').hover();
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  return panel;
}

const collapsedCaret = (page: Page) =>
  page.evaluate(() => window.getSelection()?.isCollapsed === true);

test("选中带 style 下划线文字点恢复默认：标签对整对移除、文字与标签外文本不变", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  await boot(page);
  await page.screenshot({ path: path.join(OUT, "1-styled-underlines.png") });

  await selectUnderline(page);
  const panel = await openUnderlinePanel(page);
  await page.screenshot({ path: path.join(OUT, "2-panel-open.png") });

  await panel.locator('[data-testid="capsule-underline-restore"]').click();
  await expect(page.locator(".cm-underline")).toHaveCount(0, {
    timeout: 3000,
  });
  const after = await storeState(page);
  expect(after.content).toBe(RESTORED);
  expect(after.content).toBe(SAMPLE.replace(OPEN_TAG, "").replace("</u>", ""));
  expect(after.content.startsWith("第一段正文。\n\n")).toBe(true);
  expect(after.content.endsWith("尾文\n\n无下划线文字\n")).toBe(true);
  const decoration = await page.evaluate(() => {
    const line = Array.from(document.querySelectorAll(".cm-line")).find((l) =>
      l.textContent?.includes("甲乙丙丁"),
    );
    return line ? getComputedStyle(line).textDecorationLine : null;
  });
  expect(decoration).not.toBeNull();
  expect(decoration).not.toContain("underline");
  await page.screenshot({ path: path.join(OUT, "3-selected-restored.png") });
});

test("折叠光标在下划线文字中间点恢复默认：所在标签对被剥除", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  await boot(page);
  await selectUnderline(page);
  const panel = await openUnderlinePanel(page);

  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  expect(await collapsedCaret(page)).toBe(true);
  expect((await storeState(page)).content).toBe(SAMPLE);
  await expect(panel).toBeVisible();

  await panel.locator('[data-testid="capsule-underline-restore"]').click();
  await expect(page.locator(".cm-underline")).toHaveCount(0, {
    timeout: 3000,
  });
  expect((await storeState(page)).content).toBe(RESTORED);
  await page.screenshot({ path: path.join(OUT, "4-collapsed-restored.png") });
});

test("折叠光标在无下划线文本点恢复默认：不误删、文档无 dirty 副作用", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  await boot(page);
  await page
    .locator(".cm-line")
    .filter({ hasText: "无下划线文字" })
    .click({ clickCount: 3 });
  await expect(page.locator('[data-testid="selection-capsule"]')).toBeVisible({
    timeout: 3000,
  });
  const panel = await openUnderlinePanel(page);
  await page.keyboard.press("ArrowLeft");
  expect(await collapsedCaret(page)).toBe(true);

  const before = await storeState(page);
  expect(before.dirty).toBe(false);
  await panel.locator('[data-testid="capsule-underline-restore"]').click();
  await page.waitForTimeout(250);
  const after = await storeState(page);
  expect(after.content).toBe(before.content);
  expect(after.dirty).toBe(false);
  await expect(page.locator(".cm-underline")).toHaveCount(1);
  await page.screenshot({ path: path.join(OUT, "5-empty-noop.png") });
});
