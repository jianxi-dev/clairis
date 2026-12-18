// #2836 格式刷状态机：仅作用选区所在段落、下划线局部补丁、重入守卫不循环，
// 双击粘滞后 Esc / 再点格式刷按钮 / 编辑器失焦退出。真实鼠标键盘 + 面板点击链路。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const OUT = path.join(process.cwd(), ".artifacts", "2836", "screens");

async function boot(page: Page, doc: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((content) => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t: string) => void;
      __biaoyue_store__: {
        getState: () => { setEditorMode: (mode: string) => void };
      };
      __biaoyue_editor_store__: {
        getState: () => { setConfig: (c: Record<string, unknown>) => void };
      };
    };
    w.__biaoyue_openFile__("/tmp/painter-2836.md", content, "painter-2836.md");
    w.__biaoyue_store__.getState().setEditorMode("edit");
    w.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  }, doc);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

const content = (page: Page): Promise<string> =>
  page.evaluate(() => {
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

/** 真实三击选中正文第 index 行。 */
async function selectLine(page: Page, index: number): Promise<void> {
  const viewport = page.viewportSize()!;
  const farX = viewport.width - 40;
  const box = (await page.locator(".cm-line").nth(index).boundingBox())!;
  await page.mouse.click(farX, box.y + box.height / 2, { clickCount: 3 });
}

async function selectionInfo(page: Page): Promise<{
  text: string;
  rects: Array<{ top: number; bottom: number }>;
}> {
  return page.evaluate(() => {
    const ref = (
      window as unknown as {
        __biaoyue_editor_ref__?: {
          getActiveEditorView: () => {
            state: {
              doc: {
                sliceString: (from: number, to: number) => string;
              };
              selection: { main: { from: number; to: number } };
            };
          } | null;
        };
      }
    ).__biaoyue_editor_ref__?.getActiveEditorView();
    const sel = ref?.state.selection.main;
    const rects = Array.from(
      document.querySelectorAll(".cm-selectionBackground"),
    ).map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom };
    });
    return {
      text: ref && sel ? ref.state.doc.sliceString(sel.from, sel.to) : "",
      rects,
    };
  });
}

test("单击取格式后刷到目标段：仅选区段落变化，选区外无格式与额外选区蒙层", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  const doc = "**加粗源**\n\n普通目标文字\n\n后续段落\n";
  await boot(page, doc);
  const capsule = page.locator('[data-testid="selection-capsule"]');
  const painter = capsule.locator('[data-action="painter"]');

  await selectLine(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await painter.click();
  await expect(painter).toHaveClass(/is-active/);
  await page.screenshot({ path: path.join(OUT, "1-single-click-armed.png") });

  await selectLine(page, 2);
  const expected = "**加粗源**\n\n**普通目标文字**\n\n后续段落\n";
  await expect.poll(() => content(page), { timeout: 3000 }).toBe(expected);
  await expect(painter).not.toHaveClass(/is-active/);

  const beforeLines = doc.split("\n");
  const afterLines = (await content(page)).split("\n");
  const changedLines = afterLines.filter((line, i) => line !== beforeLines[i]);
  expect(changedLines).toEqual(["**普通目标文字**"]);
  expect(afterLines[0]).toBe(beforeLines[0]);
  expect(afterLines[4]).toBe(beforeLines[4]);

  const info = await selectionInfo(page);
  expect(info.text).toBe("普通目标文字");
  const targetBox = (await page
    .locator(".cm-line")
    .filter({ hasText: "普通目标文字" })
    .boundingBox())!;
  expect(info.rects.length).toBeGreaterThan(0);
  for (const rect of info.rects) {
    expect(rect.top).toBeGreaterThanOrEqual(targetBox.y - 1);
    expect(rect.bottom).toBeLessThanOrEqual(targetBox.y + targetBox.height + 1);
  }
  await page.screenshot({ path: path.join(OUT, "2-single-click-applied.png") });
});

test("双击粘滞逐段刷，Esc 退出后不再应用，应用次数有界不循环", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  const doc = "**加粗源**\n\n目标一\n\n目标二\n\n后续段落\n";
  await boot(page, doc);
  const capsule = page.locator('[data-testid="selection-capsule"]');
  const painter = capsule.locator('[data-action="painter"]');

  await selectLine(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await painter.dblclick();
  await expect(painter).toHaveClass(/is-active/);

  await page.evaluate(() => {
    const ref = (
      window as unknown as {
        __biaoyue_editor_ref__: {
          getActiveEditorView: () => {
            dispatch: (...args: unknown[]) => unknown;
          };
        };
      }
    ).__biaoyue_editor_ref__.getActiveEditorView();
    const orig = ref.dispatch.bind(ref);
    const w = window as unknown as { __painterDispatchCount?: number };
    w.__painterDispatchCount = 0;
    ref.dispatch = (...args: unknown[]) => {
      w.__painterDispatchCount = (w.__painterDispatchCount ?? 0) + 1;
      return orig(...args);
    };
  });

  await selectLine(page, 2);
  const expected = "**加粗源**\n\n**目标一**\n\n目标二\n\n后续段落\n";
  await expect.poll(() => content(page), { timeout: 3000 }).toBe(expected);
  await expect(painter).toHaveClass(/is-active/);
  await page.waitForTimeout(250);
  const c1 = await page.evaluate(
    () =>
      (window as unknown as { __painterDispatchCount?: number })
        .__painterDispatchCount ?? 0,
  );
  await page.waitForTimeout(450);
  const c2 = await page.evaluate(
    () =>
      (window as unknown as { __painterDispatchCount?: number })
        .__painterDispatchCount ?? 0,
  );
  expect(c2).toBe(c1);
  expect(c1).toBeLessThanOrEqual(12);
  expect(await content(page)).toBe(expected);
  await page.screenshot({ path: path.join(OUT, "3-sticky-applied.png") });

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="selection-capsule"]')).toHaveCount(
    0,
  );
  await selectLine(page, 4);
  await page.waitForTimeout(450);
  expect(await content(page)).toBe(expected);
  const refreshed = page.locator(
    '[data-testid="selection-capsule"] [data-action="painter"]',
  );
  await expect(refreshed).not.toHaveClass(/is-active/);
  await page.screenshot({ path: path.join(OUT, "4-sticky-esc-released.png") });
});

test("双击粘滞后再次点击格式刷按钮退出粘滞", async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  const doc = "**加粗源**\n\n目标一\n\n后续段落\n";
  await boot(page, doc);
  const capsule = page.locator('[data-testid="selection-capsule"]');
  const painter = capsule.locator('[data-action="painter"]');

  await selectLine(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await painter.dblclick();
  await expect(painter).toHaveClass(/is-active/);
  await painter.click();
  await expect(painter).not.toHaveClass(/is-active/);

  await selectLine(page, 2);
  await page.waitForTimeout(450);
  expect(await content(page)).toBe(doc);
  await page.screenshot({ path: path.join(OUT, "5-reclick-exited.png") });
});

test("双击粘滞后编辑器失焦退出粘滞", async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  const doc = "**加粗源**\n\n目标一\n\n后续段落\n";
  await boot(page, doc);
  const capsule = page.locator('[data-testid="selection-capsule"]');
  const painter = capsule.locator('[data-action="painter"]');

  await selectLine(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await painter.dblclick();
  await expect(painter).toHaveClass(/is-active/);

  await page.locator('[data-testid="pane-header"]').click({
    position: { x: 5, y: 5 },
  });
  await page.waitForTimeout(150);
  await selectLine(page, 2);
  await page.waitForTimeout(450);
  expect(await content(page)).toBe(doc);
  const refreshed = page.locator(
    '[data-testid="selection-capsule"] [data-action="painter"]',
  );
  await expect(refreshed).not.toHaveClass(/is-active/);
  await page.screenshot({ path: path.join(OUT, "6-blur-exited.png") });
});

test("下划线格式刷限于选区邻域，文档其余部分源码零改动", async ({ page }) => {
  mkdirSync(OUT, { recursive: true });
  const sourceTag =
    '<u style="text-decoration-style:dashed;text-decoration-color:#f0000e">下划线源</u>';
  const doc = `${sourceTag}\n\n目标文字\n\n后续段落\n`;
  await boot(page, doc);
  const capsule = page.locator('[data-testid="selection-capsule"]');
  const painter = capsule.locator('[data-action="painter"]');

  await selectLine(page, 0);
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await painter.click();
  await expect(painter).toHaveClass(/is-active/);

  await selectLine(page, 2);
  const expectedTarget =
    '<u style="text-decoration-style:dashed;text-decoration-color:#f0000e;--u-color:#f0000e">目标文字</u>';
  const expected = `${sourceTag}\n\n${expectedTarget}\n\n后续段落\n`;
  await expect.poll(() => content(page), { timeout: 3000 }).toBe(expected);

  const beforeLines = doc.split("\n");
  const afterLines = (await content(page)).split("\n");
  expect(afterLines.filter((line, i) => line !== beforeLines[i])).toEqual([
    expectedTarget,
  ]);
  expect(afterLines[0]).toBe(sourceTag);
  expect(afterLines[4]).toBe("后续段落");
  await page.screenshot({ path: path.join(OUT, "7-underline-localized.png") });
});
