// #2834 任务列表编辑态：Tab 一次=视觉一级（2 空格步长，1.5em 与预览一致）+
// 点勾选框/Tab/点正文光标落勾选框之后 + 行首退格先退层（顶层才合并）+
// 关爱模式切换任务缩进与光标位置不变。真实 keydown/EditorView 链路。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const OUT = path.join(process.cwd(), ".artifacts", "2834", "screens");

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

const DOC = "- [ ] 一级任务\n- [ ] 二号任务\n\n普通段落";

async function openDoc(page: Page, doc: string = DOC): Promise<void> {
  await page.evaluate(
    ([d]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        }
      ).__biaoyue_openFile__("/Users/test/tasks.md", d, "tasks.md");
    },
    [doc],
  );
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit")
    await modeBtn.click();
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function storeContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { tabs: Record<string, { content: string }> };
      };
    };
    return Object.values(w.__biaoyue_store__.getState().tabs)[0].content;
  });
}

async function editorCaret(
  page: Page,
): Promise<{ head: number; x: number } | null> {
  return page.evaluate(() => {
    const ref = (
      window as unknown as {
        __biaoyue_editor_ref__?: {
          getActiveEditorView: () => {
            state: { selection: { main: { head: number } } };
            coordsAtPos: (pos: number) => { left: number } | null;
          } | null;
        };
      }
    ).__biaoyue_editor_ref__?.getActiveEditorView();
    if (!ref) return null;
    const head = ref.state.selection.main.head;
    const coords = ref.coordsAtPos(head);
    return { head, x: coords ? coords.left : -1 };
  });
}

async function checkboxRects(
  page: Page,
): Promise<
  Array<{ left: number; right: number; top: number; bottom: number }>
> {
  return page.locator('[data-testid="task-checkbox"]').evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    }),
  );
}

/** 点第 index 行行尾，把光标放到行尾。 */
async function clickLineEnd(page: Page, index: number): Promise<void> {
  const line = page.locator(".cm-line").nth(index);
  const box = (await line.boundingBox())!;
  await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
}

test("Tab 进二级：源码缩进恰为 2 空格（一次一级）", async ({ page }) => {
  await boot(page);
  await openDoc(page);

  await clickLineEnd(page, 0);
  await page.keyboard.press("Tab");

  const tabs = await storeContent(page);
  expect(tabs.split("\n")[0]).toBe("  - [ ] 一级任务");
  expect(tabs).not.toContain("\n      - [ ] 一级任务");
});

test("Tab 进二级：缩进步长 = CSS 1.5em，与预览态二级缩进一致（≤2px）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page);

  // 第二行（二号任务）Tab 进二级（一级任务之下）
  await clickLineEnd(page, 1);
  await page.keyboard.press("Tab");
  await expect
    .poll(() => storeContent(page), { timeout: 5000 })
    .toContain("\n  - [ ] 二号任务");

  const edit = await page.evaluate(() => {
    const lines = Array.from(
      document.querySelectorAll<HTMLElement>(".cm-content .cm-line.cm-list"),
    );
    const pads = lines.map((el) =>
      parseFloat(getComputedStyle(el).paddingInlineStart),
    );
    const fontSize = parseFloat(
      getComputedStyle(document.querySelector(".cm-content")!).fontSize,
    );
    return { pads, fontSize };
  });
  expect(edit.pads).toHaveLength(2);
  const editStep = edit.pads[1] - edit.pads[0];
  // 一次 Tab = 1 级视觉缩进 = CSS 1.5em ±2px
  expect(Math.abs(editStep - edit.fontSize * 1.5)).toBeLessThanOrEqual(2);

  mkdirSync(OUT, { recursive: true });
  await page.screenshot({ path: path.join(OUT, "1-edit-tab-indent.png") });

  // 预览态：嵌套 ul 的每级缩进（padding-inline-start）= 编辑态步长 ±2px
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  await modeBtn.click();
  await expect(modeBtn).toHaveAttribute("data-mode", "preview");
  const previewPad = await page.evaluate(() => {
    const nested = document.querySelector<HTMLElement>(
      ".preview-content ul ul",
    );
    if (!nested) return null;
    return parseFloat(getComputedStyle(nested).paddingInlineStart);
  });
  expect(previewPad).not.toBeNull();
  expect(Math.abs(editStep - previewPad!)).toBeLessThanOrEqual(2);
  await page.screenshot({
    path: path.join(OUT, "2-preview-nested-indent.png"),
  });
});

test("Tab 后光标落在勾选框之后的正文处", async ({ page }) => {
  await boot(page);
  await openDoc(page);

  await clickLineEnd(page, 0);
  await page.keyboard.press("Tab");

  const cbs = await checkboxRects(page);
  const caret = await editorCaret(page);
  expect(caret).not.toBeNull();
  expect(cbs.length).toBeGreaterThan(0);
  expect(caret!.x).toBeGreaterThan(cbs[0]!.right);
  // 光标在二级行正文首（marker `  - [ ] ` 之后）
  expect(caret!.head).toBe(8);
  await page.screenshot({ path: path.join(OUT, "3-caret-after-tab.png") });
});

test("点击任务行勾选框右侧正文区域：光标在勾选框右缘之后", async ({ page }) => {
  await boot(page);
  await openDoc(page);

  const cbs = await checkboxRects(page);
  expect(cbs.length).toBeGreaterThan(0);
  // 点正文文字中间（勾选框右侧正文区域）
  await page.mouse.click(
    cbs[0]!.right + 30,
    (cbs[0]!.top + cbs[0]!.bottom) / 2,
  );

  const caret = await editorCaret(page);
  expect(caret).not.toBeNull();
  expect(caret!.x).toBeGreaterThan(cbs[0]!.right);
});

test("点勾选框：切换完成态且光标落正文首（勾选框右缘之后）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page);

  await page.locator('[data-testid="task-checkbox"]').first().click();
  await expect
    .poll(() => storeContent(page), { timeout: 5000 })
    .toBe("- [x] 一级任务\n- [ ] 二号任务\n\n普通段落");

  const cbs = await checkboxRects(page);
  const caret = await editorCaret(page);
  expect(caret).not.toBeNull();
  expect(caret!.x).toBeGreaterThan(cbs[0]!.right);
  // 光标在正文首：`- [x] 一级任务` 的「一」之前（位置 6）
  expect(caret!.head).toBe(6);
  await page.screenshot({
    path: path.join(OUT, "4-checkbox-click-caret.png"),
  });
});

test("二级行首退格：先退层回一级（不合并上一行）", async ({ page }) => {
  await boot(page);
  await openDoc(page);

  // 先造出二级任务行
  await clickLineEnd(page, 0);
  await page.keyboard.press("Tab");
  await expect
    .poll(() => storeContent(page), { timeout: 5000 })
    .toContain("  - [ ] 一级任务");

  // 光标放到二级行行首（勾选框前）
  const line2 = page.locator(".cm-line").nth(0);
  const box2 = (await line2.boundingBox())!;
  await page.mouse.click(box2.x + 2, box2.y + box2.height / 2);
  await page.keyboard.press("Backspace");

  const content = await storeContent(page);
  // 退层：缩进移除，行仍是任务行且未与上一行合并
  expect(content.split("\n")[0]).toBe("- [ ] 一级任务");
  expect(content).not.toContain("任务普通段落");
  await page.screenshot({
    path: path.join(OUT, "5-nested-backspace-outdent.png"),
  });
});

test("顶层行首退格：合并到上一行（取消误合并）", async ({ page }) => {
  await boot(page);
  await openDoc(page);

  // 光标放到第二行（顶层任务）行首
  const line2 = page.locator(".cm-line").nth(1);
  const box2 = (await line2.boundingBox())!;
  await page.mouse.click(box2.x + 2, box2.y + box2.height / 2);
  await page.keyboard.press("Backspace");

  const content = await storeContent(page);
  expect(content).toContain("- [ ] 一级任务- [ ] 二号任务");
  expect(content).not.toContain("\n- [ ] 二号任务");
  await page.screenshot({
    path: path.join(OUT, "6-top-level-backspace-merge.png"),
  });
});

test("关爱模式切换后任务缩进与光标位置不变（回归确认）", async ({ page }) => {
  await boot(page);
  await openDoc(page);

  // 造二级行
  await clickLineEnd(page, 1);
  await page.keyboard.press("Tab");
  await expect
    .poll(() => storeContent(page), { timeout: 5000 })
    .toContain("\n  - [ ] 二号任务");

  const measure = async () =>
    page.evaluate(() => {
      const lines = Array.from(
        document.querySelectorAll<HTMLElement>(".cm-content .cm-line.cm-list"),
      );
      const pads = lines.map((el) =>
        parseFloat(getComputedStyle(el).paddingInlineStart),
      );
      const ref = (
        window as unknown as {
          __biaoyue_editor_ref__: {
            getActiveEditorView: () => {
              state: { selection: { main: { head: number } } };
              coordsAtPos: (pos: number) => { left: number } | null;
            };
          };
        }
      ).__biaoyue_editor_ref__.getActiveEditorView();
      const head = ref.state.selection.main.head;
      const coords = ref.coordsAtPos(head);
      const cbs = Array.from(
        document.querySelectorAll<HTMLElement>('[data-testid="task-checkbox"]'),
      ).map((el) => el.getBoundingClientRect().left);
      return { pads, head, x: coords ? coords.left : -1, cbs };
    });
  const before = await measure();

  // 切关爱模式：设置 → 阅读 → 关爱界面「大」(1.2x)
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setScene("settings");
  });
  await page.locator('[data-settings-nav="reading"]').click();
  await page.getByTestId("pane-scale-large").click();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.dataset.paneScaleActive),
    )
    .toBe("true");
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
  await expect
    .poll(() => page.locator(".cm-content").count(), { timeout: 5000 })
    .toBeGreaterThan(0);

  const after = await measure();
  expect(Math.abs(after.pads[0]! - before.pads[0]!)).toBeLessThanOrEqual(1);
  expect(Math.abs(after.pads[1]! - before.pads[1]!)).toBeLessThanOrEqual(1);
  expect(after.head).toBe(before.head);
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(1);
  for (let i = 0; i < before.cbs.length; i += 1) {
    expect(Math.abs(after.cbs[i]! - before.cbs[i]!)).toBeLessThanOrEqual(1);
  }
  await page.screenshot({
    path: path.join(OUT, "7-care-mode-invariant.png"),
  });
});
