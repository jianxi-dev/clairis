import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page, path: string, doc: string): Promise<void> {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ({ path, doc }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(path, doc, path.split("/").pop());
      win.__biaoyue_store__.getState().setEditorMode("edit");
    },
    { path, doc },
  );
  await page.waitForTimeout(400);
}

async function docText(page: Page): Promise<string> {
  return page.evaluate(() =>
    (window as unknown as Record<string, any>).__biaoyue_editor_ref__
      .getActiveEditorView()
      .state.doc.toString(),
  );
}

async function selectPhrase(page: Page, phrase: string): Promise<void> {
  await page.evaluate((phrase) => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const doc = view.state.doc.toString();
    const from = doc.indexOf(phrase);
    if (from < 0) throw new Error(`phrase not found: ${phrase}`);
    view.focus();
    view.dispatch({ selection: { anchor: from, head: from + phrase.length } });
  }, phrase);
  await page.waitForTimeout(450);
}

test("多级任务：点击左侧缩进仍落在正文起点，输入不破坏任务标记", async ({
  page,
}) => {
  const doc =
    "- [ ] sdlk\n- [ ] sdlkf\n      - [ ] 数量肯德基发\n      - [ ] 索拉卡党风建设\n";
  await boot(page, "/tmp/1220-task.md", doc);
  const rect = await page.evaluate(() => {
    const line = document.querySelectorAll(".cm-line")[2] as HTMLElement;
    const r = line.getBoundingClientRect();
    return { x: r.x, y: r.y, h: r.height };
  });
  await page.mouse.click(rect.x + 4, rect.y + rect.h / 2);
  await page.waitForTimeout(120);
  const caret = await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    const view = win.__biaoyue_editor_ref__.getActiveEditorView();
    const head = view.state.selection.main.head;
    const line = view.state.doc.lineAt(head);
    return { column: head - line.from, line: line.number };
  });
  expect(caret.line).toBe(3);
  expect(caret.column).toBe(12);
  await page.keyboard.type("AB");
  await page.waitForTimeout(120);
  expect(await docText(page)).toBe(
    "- [ ] sdlk\n- [ ] sdlkf\n      - [ ] AB数量肯德基发\n      - [ ] 索拉卡党风建设\n",
  );
  await expect(page.locator('[data-testid="task-checkbox"]')).toHaveCount(4);
});

test("格式刷锁定后重复刷已下划线文字不嵌套 <u>、不露出格式源码", async ({
  page,
}) => {
  const stamp =
    "text-decoration-style:wavy;text-decoration-color:#419e34;--u-color:#419e34";
  const source = `<u style="${stamp}">源格式</u>`;
  const target =
    "1. 假期台账（年度预录） → 假期开始前 5 天触发待办 → 按假期类型分流";
  await boot(page, "/tmp/1220-painter.md", `${source}\n\n${target}\n`);
  const sourceBox = await page.locator(".cm-line").first().boundingBox();
  await page.mouse.click(
    sourceBox!.x + sourceBox!.width - 40,
    sourceBox!.y + sourceBox!.height / 2,
    { clickCount: 3 },
  );
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('[data-action="painter"]').dblclick();
  await expect(capsule.locator('[data-action="painter"]')).toHaveClass(
    /is-active/,
  );
  await selectPhrase(page, "假期开始前 5 天触发待办");
  await selectPhrase(page, "假期开始前");
  await selectPhrase(page, "5 天触发待办");
  const text = await docText(page);
  expect(text.match(/<u\b/g)).toHaveLength(2);
  expect(text).not.toContain("<u><u");
  expect(text).not.toContain("<u style=</u>");
  expect(text).toContain(`<u style="${stamp}">假期开始前 5 天触发待办</u>`);
  const rendered = await page.locator(".cm-line").nth(2).textContent();
  expect(rendered).not.toContain("<u");
});

test("表格单元格下划线即时显示并可撤销/重做，离焦后写回文档可撤销", async ({
  page,
}) => {
  const doc = "| A | B |\n| --- | --- |\n| hello world | x |\n";
  await boot(page, "/tmp/1220-table.md", doc);
  await page
    .locator(".cm-table-cell-text")
    .filter({ hasText: "hello world" })
    .click();
  await page.waitForTimeout(250);
  const selectWord = async (): Promise<void> => {
    await page.evaluate(() => {
      const editor = document.querySelector(
        ".cm-table-cell-input",
      ) as HTMLElement;
      editor.focus();
      const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
      let node: Node | null = null;
      while (walker.nextNode()) {
        if (walker.currentNode.textContent?.includes("world")) {
          node = walker.currentNode;
          break;
        }
      }
      if (!node) throw new Error("cell text node missing");
      const index = node.textContent!.indexOf("world");
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 5);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
      document.dispatchEvent(new Event("selectionchange"));
    });
    await page.waitForTimeout(220);
  };
  await selectWord();
  await page.locator('.capsule-btn[data-action="format-underline"]').click();
  await page
    .locator(
      '[data-testid="capsule-underline-panel"] button[aria-label="下划线波浪"]',
    )
    .click();
  await page.waitForTimeout(250);
  await expect(page.locator(".cm-table-cell-input u")).toHaveAttribute(
    "style",
    /text-decoration-style:wavy/,
  );
  const cleared = await page.evaluate(() => {
    const word = window.getSelection()?.getRangeAt(0).getBoundingClientRect();
    const panel = document
      .querySelector('[data-testid="capsule-underline-panel"]')
      ?.getBoundingClientRect();
    return Boolean(word && panel && panel.top >= word.bottom - 1);
  });
  expect(cleared).toBe(true);
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(250);
  await expect(page.locator(".cm-table-cell-input u")).toHaveCount(0);
  await page.keyboard.press("Meta+Shift+z");
  await page.waitForTimeout(250);
  await expect(page.locator(".cm-table-cell-input u")).toHaveCount(1);
  await page.mouse.click(1300, 600);
  await page.waitForTimeout(350);
  expect(await docText(page)).toContain(
    '<u style="text-decoration-style:wavy">world</u>',
  );
  await page.keyboard.press("Meta+z");
  await page.waitForTimeout(350);
  expect(await docText(page)).toBe(doc);
});

test("连续高亮块手柄逐卡片对齐，不全部堆到第一张卡片", async ({ page }) => {
  const doc =
    "> [!highlight] 上课了\n> 内容一\n> [!TIP] 提示\n> 内容二\n> [!QUESTION] 询问\n> 内容三\n";
  await boot(page, "/tmp/1220-callout.md", doc);
  await page.waitForTimeout(250);
  const metrics = await page.evaluate(() => {
    const cards = [...document.querySelectorAll(".cm-callout")].map((el) =>
      Math.round(el.getBoundingClientRect().top),
    );
    const handles = [...document.querySelectorAll(".cm-block-handle")]
      .filter((el) => {
        const icon = el.querySelector("[data-icon]")?.getAttribute("data-icon");
        return icon === "CalloutOutlined" || icon === "HighlightBlockOutlined";
      })
      .map((el) => Math.round(el.getBoundingClientRect().top));
    return { cards, handles };
  });
  expect(metrics.cards).toHaveLength(3);
  expect(metrics.handles).toHaveLength(3);
  for (let i = 0; i < 3; i += 1) {
    expect(
      Math.abs(metrics.handles[i]! - metrics.cards[i]!),
    ).toBeLessThanOrEqual(2);
  }
});

test("表格带列宽注释时悬停表格左侧仍出现转换手柄", async ({ page }) => {
  const doc =
    "<!-- table-widths: 50,50 -->\n<!-- table-widths: 60,40 -->\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n后续段落。\n";
  await boot(page, "/tmp/1220-width-table.md", doc);
  await page.waitForTimeout(250);
  const box = await page.locator(".cm-table-wrap").first().boundingBox();
  if (!box) throw new Error("table widget missing");
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.move(box.x + 22, box.y + 22);
  await page.waitForTimeout(500);
  const handle = page
    .locator(
      '.cm-block-handle.cm-block-handle-visible:has([data-icon="TableGridOutlined"])',
    )
    .first();
  await expect(handle).toHaveCount(1);
});

test("新建空白文档：第一行可输入文字，斜杠可见并弹出菜单", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .newTab();
  });
  await page.waitForTimeout(500);
  const line = await page.locator(".cm-line").first().boundingBox();
  if (!line) throw new Error("new document line missing");
  await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
  await page.keyboard.type("abc");
  await page.waitForTimeout(150);
  expect(await docText(page)).toContain("abc");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("/");
  await page.waitForTimeout(250);
  expect(await docText(page)).toContain("/");
  await expect(page.locator(".mdb-slash-menu")).toBeVisible();
  await expect(page.locator(".cm-line").first()).toContainText("/");
});
