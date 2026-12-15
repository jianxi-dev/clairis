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
    window.__biaoyue_openFile__("/tmp/cell-underline.md", md, "cell-underline.md");
    window.__biaoyue_store__.getState().setEditorMode("edit");
  }, markdown);
  await page.locator(".cm-content").waitFor({ state: "visible", timeout: 10000 });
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
      await capsule.locator('.capsule-btn[data-action="format-underline"]').hover();
      await expect(panel).toBeVisible({ timeout: 3000 });
      await page.waitForTimeout(250);
    }
    await panel.locator('.capsule-underline-hollow-dot').click();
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
    swatches: Array.from(node.querySelectorAll(".capsule-swatch.is-active")).map(
      (n) => n.getAttribute("data-swatch"),
    ),
    styles: Array.from(node.querySelectorAll(".capsule-panel-sample.is-active")).map(
      (n) => n.getAttribute("aria-label"),
    ),
  }));
}

test("多行单元格：Backspace / Delete 只删字符，不清空整格", async ({ page }) => {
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
    (document.querySelector(".cm-table-cell-input") as HTMLElement | null)?.blur();
  });
  await page.waitForTimeout(500);

  const source = await readSource(page);
  expect(source).toContain(
    '<u style="text-decoration-style:dashed;text-decoration-color:#419e34;--u-color:#419e34">',
  );
  expect(source).not.toContain("<u><u");
});
