import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const ARTIFACT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../.artifacts/2568-cell-underline",
);
mkdirSync(ARTIFACT_DIR, { recursive: true });

const CUSTOM_STYLES = [
  "hollow-dot",
  "filled-dot",
  "sketch-pencil",
  "sketch-marker",
];

const DOC = [
  "| 线型 | 内容 |",
  "| --- | --- |",
  ...CUSTOM_STYLES.map(
    (value, index) =>
      `| ${value} | <u style="text-decoration-style:${value};text-decoration-color:#419e34;--u-color:#419e34">文字${index}</u> |`,
  ),
  "| 实线 | <u>普通</u> |",
].join("\n");

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
}

async function openDoc(page: Page, markdown: string): Promise<void> {
  await page.evaluate((md) => {
    window.__biaoyue_openFile__(
      "/tmp/cell-underline.md",
      md,
      "cell-underline.md",
    );
    window.__biaoyue_store__.getState().setEditorMode("edit");
  }, markdown);
  await page
    .locator(".cm-content")
    .waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(400);
}

async function readSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const state = store.getState();
    return state.tabs[state.activeTabId]?.content as string;
  });
}

function cell(page: Page, row: number, col: number): Locator {
  return page.locator(
    `.cm-table td[data-row="${row}"][data-col="${col}"], .cm-table th[data-row="${row}"][data-col="${col}"]`,
  );
}

test("显示层：自绘线型关掉原生线且画一条，普通 <u> 保留原生线", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, DOC);

  for (let index = 0; index < CUSTOM_STYLES.length; index += 1) {
    const u = cell(page, index, 1).locator("u").first();
    await expect(u).toHaveCount(1);
    const computed = await u.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        line: style.textDecorationLine,
        thickness: style.textDecorationThickness,
        backgroundImage: style.backgroundImage,
        className: node.getAttribute("class"),
      };
    });
    expect(computed.line).toBe("none");
    expect(computed.thickness).toBe("0px");
    expect(computed.className).toBe(`cm-underline-${CUSTOM_STYLES[index]}`);
    // 圆点型画在 background-image，手绘型画在 ::after，两者都非空。
    const painted = await u.evaluate((node) => {
      const after = getComputedStyle(node, "::after");
      return (
        getComputedStyle(node).backgroundImage !== "none" ||
        after.backgroundColor !== "rgba(0, 0, 0, 0)"
      );
    });
    expect(painted).toBe(true);
    await u.screenshot({
      path: `${ARTIFACT_DIR}/display-${CUSTOM_STYLES[index]}.png`,
    });
  }

  const plain = cell(page, CUSTOM_STYLES.length, 1).locator("u").first();
  await expect(plain).toHaveCount(1);
  await expect
    .poll(async () =>
      plain.evaluate((node) => getComputedStyle(node).textDecorationLine),
    )
    .toBe("underline");
});

test("编辑层：打开单元格后自绘线型同样只画一条", async ({ page }) => {
  await boot(page);
  await openDoc(page, DOC);

  await cell(page, 0, 1).click();
  await page.waitForTimeout(500);

  const u = page.locator(".cm-table-cell-input u").first();
  await expect(u).toHaveCount(1);
  const computed = await u.evaluate((node) => {
    const style = getComputedStyle(node);
    return {
      line: style.textDecorationLine,
      thickness: style.textDecorationThickness,
      className: node.getAttribute("class"),
      backgroundImage: style.backgroundImage,
    };
  });
  expect(computed.line).toBe("none");
  expect(computed.thickness).toBe("0px");
  expect(computed.className).toBe("cm-underline-hollow-dot");
  expect(computed.backgroundImage).not.toBe("none");
  await u.screenshot({ path: `${ARTIFACT_DIR}/editing-hollow-dot.png` });
});

test("重复应用线型不产生嵌套 <u>（每层各画一条 = 多一条线）", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, ["| A | B |", "| --- | --- |", "| 1 | 2 |"].join("\n"));

  await cell(page, 0, 0).click();
  await page.waitForTimeout(500);

  const selectAll = (): Promise<void> =>
    page.evaluate(() => {
      const editor = document.querySelector(".cm-table-cell-input");
      const range = document.createRange();
      range.selectNodeContents(editor as Node);
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    });

  for (let round = 0; round < 2; round += 1) {
    await selectAll();
    await page.waitForTimeout(200);
    const capsule = page.locator('[data-testid="selection-capsule"]');
    const panel = page.locator('[data-testid="capsule-underline-panel"]');
    if (!(await panel.isVisible())) {
      await capsule
        .locator('.capsule-btn[data-action="format-underline"]')
        .hover();
      await expect(panel).toBeVisible({ timeout: 3000 });
      await page.waitForTimeout(250);
    }
    await panel.locator(".capsule-underline-hollow-dot").click();
    await page.waitForTimeout(350);
  }

  const editing = await page.evaluate(() => {
    const editor = document.querySelector(".cm-table-cell-input");
    return {
      html: editor?.innerHTML ?? "",
      nested: editor?.querySelectorAll("u u").length ?? 0,
    };
  });
  expect(editing.nested).toBe(0);
  expect(editing.html).not.toContain("<u><u");

  await cell(page, 0, 1).click();
  await page.waitForTimeout(500);

  const source = await readSource(page);
  expect(source).not.toContain("<u><u");
  expect(source).not.toContain("</u></u>");

  const display = await page.evaluate(() => {
    const body = document.querySelector(
      'td[data-row="0"][data-col="0"] .cm-table-cell-text',
    );
    return {
      uCount: body?.querySelectorAll("u").length ?? 0,
      nested: body?.querySelectorAll("u u").length ?? 0,
    };
  });
  expect(display.uCount).toBe(1);
  expect(display.nested).toBe(0);
  await cell(page, 0, 0).screenshot({
    path: `${ARTIFACT_DIR}/reapply-no-nesting.png`,
  });
});

// ── 第七轮反馈：多行单元格删除 + 嵌套 <u> 线型 / 线色写回 ──────────────────

/** 用户文档里的真实形状：`<u>` 只包了部分文本，内部还有两个 `<br>`。 */
const MULTILINE_DOC = [
  "| 列A | 列B | 列C |",
  "| --- | --- | --- |",
  '| 甲 | 乙 | <u style="text-decoration-color:#f2962c"><br><br> 5 项内</u><br>容 |',
  "| 丙 | 丁 | 戊 |",
].join("\n");

async function openUnderlinePanel(page: Page, capsule: Locator) {
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  if (!(await panel.isVisible())) {
    await capsule
      .locator('.capsule-btn[data-action="format-underline"]')
      .hover();
    await expect(panel).toBeVisible({ timeout: 3000 });
    await page.waitForTimeout(250);
  }
  return panel;
}

async function panelActive(panel: Locator) {
  return panel.evaluate((node) => ({
    swatches: Array.from(
      node.querySelectorAll(".capsule-swatch.is-active"),
    ).map((n) => n.getAttribute("data-swatch")),
    styles: Array.from(
      node.querySelectorAll(".capsule-panel-sample.is-active"),
    ).map((n) => n.getAttribute("aria-label")),
  }));
}

test("多行单元格：Backspace / Delete 只删字符，不清空整格", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, MULTILINE_DOC);

  // 先拖选 2×2，制造显式选区（回归：选区存在时编辑层按键不得被选区删除接管）。
  const a = cell(page, 0, 0);
  const b = cell(page, 1, 1);
  const boxA = (await a.boundingBox())!;
  const boxB = (await b.boundingBox())!;
  await page.mouse.move(boxA.x + boxA.width / 2, boxA.y + boxA.height / 2);
  await page.mouse.down();
  await page.mouse.move(boxB.x + boxB.width / 2, boxB.y + boxB.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(300);

  await cell(page, 0, 2).click();
  await page.waitForTimeout(500);
  const input = page.locator(".cm-table-cell-input");
  await expect(input).toHaveCount(1);

  await page.evaluate(() => {
    const editor = document.querySelector(".cm-table-cell-input");
    const range = document.createRange();
    range.selectNodeContents(editor as Node);
    range.collapse(false);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  });

  await page.keyboard.press("Backspace");
  await page.waitForTimeout(300);

  const afterBackspace = await input.innerHTML();
  expect(afterBackspace).not.toBe("");
  expect(afterBackspace).not.toContain("5 项内</u><br>容");

  await page.keyboard.press("Delete");
  await page.waitForTimeout(300);
  expect(await input.count()).toBe(1);
  expect(await input.innerHTML()).not.toBe("");
});

test("选区胶囊：嵌套 / 部分 <u> 的线型 + 线色写回并折叠成单条", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, MULTILINE_DOC);

  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  await page.locator('.cm-table-col-bar[data-col="2"]').click();
  await page.waitForTimeout(400);

  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toHaveCount(1);
  const panel = await openUnderlinePanel(page, capsule);

  // 初始 active 读出内层 <u> 的 #f2962c（外层不是 <u>，只有 fallback 能读到）；
  // 内层是裸 <u>（无 style），线型回落默认实线（#2727）。
  expect(await panelActive(panel)).toEqual({
    swatches: ["#f2962c"],
    styles: ["下划线实线"],
  });

  await panel.locator('.capsule-panel-sample[aria-label="下划线虚线"]').click();
  await page.waitForTimeout(250);
  await panel.locator('.capsule-swatch[data-swatch="#419e34"]').click();
  await page.waitForTimeout(400);

  const source = await readSource(page);
  expect(source).toContain("text-decoration-style:dashed");
  expect(source).toContain("text-decoration-color:#419e34");

  // 显示层：折叠成单条 <u>，线型 / 线色都是新值。
  const display = await page.evaluate(() => {
    const body = document.querySelector(
      'td[data-row="0"][data-col="2"] .cm-table-cell-text',
    ) as HTMLElement;
    const u = body.querySelector("u");
    return {
      uCount: body.querySelectorAll("u").length,
      nested: body.querySelectorAll("u u").length,
      style: u?.getAttribute("style") ?? null,
      line: u ? getComputedStyle(u).textDecorationLine : null,
      color: u ? getComputedStyle(u).textDecorationColor : null,
    };
  });
  expect(display.uCount).toBe(1);
  expect(display.nested).toBe(0);
  expect(display.style).toContain("dashed");
  expect(display.style).toContain("#419e34");
  expect(display.line).toBe("underline");
  expect(display.color).toBe("rgb(65, 158, 52)");

  // 编辑层同步（关掉面板避免遮挡指针）。
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  await cell(page, 0, 2).click();
  await page.waitForTimeout(500);
  const editing = await page.locator(".cm-table-cell-input").innerHTML();
  expect(editing).toContain("dashed");
  expect(editing).toContain("#419e34");
});

test("编辑态胶囊：全选多行嵌套内容应用线型 + 线色并 blur 提交", async ({
  page,
}) => {
  await boot(page);
  await openDoc(page, MULTILINE_DOC);

  await cell(page, 0, 2).click();
  await page.waitForTimeout(500);
  const input = page.locator(".cm-table-cell-input");
  await expect(input).toHaveCount(1);

  await page.evaluate(() => {
    const editor = document.querySelector(".cm-table-cell-input");
    const range = document.createRange();
    range.selectNodeContents(editor as Node);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  });
  await page.waitForTimeout(300);

  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toHaveCount(1);
  const panel = await openUnderlinePanel(page, capsule);

  await panel.locator('.capsule-panel-sample[aria-label="下划线虚线"]').click();
  await page.waitForTimeout(250);
  await panel.locator('.capsule-swatch[data-swatch="#419e34"]').click();
  await page.waitForTimeout(300);

  const html = await input.innerHTML();
  expect(html).toContain("dashed");
  expect(html).toContain("#419e34");
  // 不产生嵌套 <u>（每层各画一条 = 多一条线）。
  expect(await page.locator(".cm-table-cell-input u u")).toHaveCount(0);

  await page.evaluate(() => {
    (
      document.querySelector(".cm-table-cell-input") as HTMLElement | null
    )?.blur();
  });
  await page.waitForTimeout(500);

  const source = await readSource(page);
  expect(source).toContain(
    '<u style="text-decoration-style:dashed;text-decoration-color:#419e34;--u-color:#419e34">',
  );
  expect(source).not.toContain("<u><u");
});

test("表格选区下划线后 Ctrl+Z：保持当前视口，不跳回文档顶部", async ({
  page,
}) => {
  await boot(page);
  await page.setViewportSize({ width: 1000, height: 900 });
  const filler = Array.from(
    { length: 12 },
    (_, i) =>
      `前置段落 ${i}：这是用来撑高文档的长文本内容，确保表格在文档下方。`,
  ).join("\n\n");
  const doc = `${filler}\n\n| 列A | 列B | 列C |\n| --- | --- | --- |\n| 单元格一 | 单元格二 | 单元格三 |\n| 下一行一 | 下一行二 | 下一行三 |\n\n${Array.from(
    { length: 30 },
    (_, i) => `后置段落 ${i}`,
  ).join("\n\n")}\n`;
  await openDoc(page, doc);

  const tableWrap = page.locator(".cm-table-wrap").first();
  await expect(tableWrap).toBeVisible();
  await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
    const table = document.querySelector<HTMLElement>(".cm-table-wrap")!;
    scroller.scrollTop = Math.max(
      0,
      scroller.scrollTop + table.getBoundingClientRect().top - 250,
    );
  });
  await page.waitForTimeout(300);

  const a = cell(page, 0, 0);
  const b = cell(page, 0, 1);
  const boxA = (await a.boundingBox())!;
  const boxB = (await b.boundingBox())!;
  await page.mouse.move(boxA.x + boxA.width / 2, boxA.y + boxA.height / 2);
  await page.mouse.down();
  await page.mouse.move(boxB.x + boxB.width / 2, boxB.y + boxB.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(400);

  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toHaveCount(1);
  const panel = await openUnderlinePanel(page, capsule);
  await panel.locator(".capsule-panel-sample").first().click();
  await page.waitForTimeout(600);
  expect(await readSource(page)).toMatch(
    /<u style="text-decoration-style:solid">/,
  );

  const before = await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
    const table = document.querySelector<HTMLElement>(".cm-table-wrap")!;
    return {
      scrollTop: scroller.scrollTop,
      tableTop: table.getBoundingClientRect().top,
    };
  });
  await page.keyboard.press("Control+z");
  await expect
    .poll(async () => (await readSource(page)).includes("<u"))
    .toBe(false);
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => {
    const scroller = document.querySelector<HTMLElement>(".cm-scroller")!;
    const table = document.querySelector<HTMLElement>(".cm-table-wrap")!;
    return {
      scrollTop: scroller.scrollTop,
      tableTop: table.getBoundingClientRect().top,
    };
  });
  expect(Math.abs(after.scrollTop - before.scrollTop)).toBeLessThanOrEqual(4);
  expect(Math.abs(after.tableTop - before.tableTop)).toBeLessThanOrEqual(4);
  expect(after.tableTop).toBeGreaterThan(0);
});

test("单格编辑下划线后撤销：焦点不在输入框也走本格快照，光标不跳文档末尾", async ({
  page,
}) => {
  await boot(page);
  await page.setViewportSize({ width: 1000, height: 800 });
  const filler = Array.from(
    { length: 10 },
    (_, i) => `前置段落 ${i}：用于把表格放到视口中部，验证撤销不跳文档底部。`,
  ).join("\n\n");
  const tail = Array.from({ length: 28 }, (_, i) => `后置段落 ${i}`).join(
    "\n\n",
  );
  await openDoc(
    page,
    `${filler}\n\n| 列A | 列B | 列C |\n| --- | --- | --- |\n| 单元格一 | 单元格二 | 单元格三 |\n| 下一行一 | 下一行二 | 下一行三 |\n\n${tail}\n\n> [!NOTE]\n> 最后一个标注块\n`,
  );
  await page.evaluate(() => {
    const sc = document.querySelector<HTMLElement>(".cm-scroller")!;
    const table = document.querySelector<HTMLElement>(".cm-table-wrap")!;
    sc.scrollTop = Math.max(
      0,
      sc.scrollTop + table.getBoundingClientRect().top - 220,
    );
  });
  await page.waitForTimeout(300);

  await cell(page, 0, 1).click();
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const editor = document.querySelector(".cm-table-cell-input")!;
    const range = document.createRange();
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && node.textContent!.trim().length < 2)
      node = walker.nextNode();
    if (!node) return;
    range.setStart(node, 0);
    range.setEnd(node, Math.min(2, node.textContent!.length));
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  });
  await page.waitForTimeout(400);
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toHaveCount(1);
  const panel = await openUnderlinePanel(page, capsule);
  await panel.locator(".capsule-panel-sample").first().click();
  await page.waitForTimeout(500);
  await expect(page.locator(".cm-table-cell-input u")).toHaveCount(1);

  const before = await page.evaluate(() => {
    const sc = document.querySelector<HTMLElement>(".cm-scroller")!;
    return {
      scrollTop: sc.scrollTop,
      scrollHeight: sc.scrollHeight,
    };
  });
  // 模拟真机焦点落在工具条/body 时的 Ctrl+Z：仍必须命中单元格本地撤销栈，
  // 不得落到全局 CM6 历史把光标/视口带去文档底部标注块。
  await page.evaluate(() => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "z",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await page.waitForTimeout(400);

  const after = await page.evaluate(() => {
    const sc = document.querySelector<HTMLElement>(".cm-scroller")!;
    const editor = document.querySelector(".cm-table-cell-input");
    const sel = window.getSelection();
    return {
      scrollTop: sc.scrollTop,
      cellInput: Boolean(editor),
      uCount: editor?.querySelectorAll("u").length ?? -1,
      selectionInCell: Boolean(
        editor &&
        sel &&
        sel.rangeCount > 0 &&
        editor.contains(sel.getRangeAt(0).commonAncestorContainer),
      ),
    };
  });
  expect(after.cellInput).toBe(true);
  expect(after.uCount).toBe(0);
  expect(after.selectionInCell).toBe(true);
  expect(after.scrollTop).toBe(before.scrollTop);
  // 仍在表格附近，绝未跳到文档底部最后一个标注块。
  const tableTop = await page
    .locator(".cm-table-wrap")
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(tableTop).toBeGreaterThan(-100);
  expect(tableTop).toBeLessThan(800);
  expect(before.scrollHeight).toBeGreaterThan(0);
});

test("已有下划线只改选中部分：前后保留原样式，不整段替换", async ({ page }) => {
  await boot(page);
  const doc = [
    "| 列 | 内容 |",
    "| --- | --- |",
    '| A | <u style="text-decoration-color:#f0000e">甲乙丙丁</u> |',
  ].join("\n");
  await openDoc(page, doc);

  await cell(page, 0, 1).click();
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    const editor = document.querySelector(".cm-table-cell-input")!;
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    let node: Node | null = null;
    while (walker.nextNode()) {
      if (walker.currentNode.textContent?.includes("甲乙丙丁")) {
        node = walker.currentNode;
        break;
      }
    }
    if (!node) throw new Error("cell underline text node missing");
    const text = node.textContent!;
    const index = text.indexOf("乙丙");
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + 2);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await page.waitForTimeout(400);

  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toHaveCount(1);
  const panel = await openUnderlinePanel(page, capsule);
  await panel.locator('.capsule-panel-sample[aria-label="下划线虚线"]').click();
  await page.waitForTimeout(300);

  const result = await page.evaluate(() => {
    const editor = document.querySelector(".cm-table-cell-input")!;
    return {
      nested: editor.querySelectorAll("u u").length,
      pieces: Array.from(editor.querySelectorAll("u")).map((u) => ({
        text: u.textContent,
        style: u.getAttribute("style") ?? "",
      })),
    };
  });
  expect(result.nested).toBe(0);
  expect(result.pieces.map((piece) => piece.text)).toEqual([
    "甲",
    "乙丙",
    "丁",
  ]);
  expect(result.pieces[0]!.style).toContain("text-decoration-color:#f0000e");
  expect(result.pieces[0]!.style).not.toContain("text-decoration-style");
  expect(result.pieces[1]!.style).toContain("text-decoration-style:dashed");
  expect(result.pieces[1]!.style).toContain("text-decoration-color:#f0000e");
  expect(result.pieces[2]!.style).toContain("text-decoration-color:#f0000e");
  expect(result.pieces[2]!.style).not.toContain("text-decoration-style");

  await page.evaluate(() => {
    (
      document.querySelector(".cm-table-cell-input") as HTMLElement | null
    )?.blur();
  });
  await page.waitForTimeout(450);
  const source = await readSource(page);
  expect(source).toContain('<u style="text-decoration-color:#f0000e">甲</u>');
  expect(source).toContain("乙丙</u>");
  expect(source).toContain('<u style="text-decoration-color:#f0000e">丁</u>');
});
