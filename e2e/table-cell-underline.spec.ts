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
