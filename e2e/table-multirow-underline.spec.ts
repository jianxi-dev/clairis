import { test, expect, type Locator, type Page } from "@playwright/test";
import { switchPaneToEdit } from "./helpers/pane-mode";

/**
 * 缺陷 #2887（对账 #4）：表格跨多行选区应用下划线后，表格不得坍塌、
 * 单元格里不得出现裸露的 <u ...> 标记文本。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = [
  "前段。",
  "",
  "| A | B | C |",
  "| --- | --- | --- |",
  "| 1 | 2 | 3 |",
  "| 4 | 5 | 6 |",
  "| 7 | 8 | 9 |",
  "",
  "后段。",
].join("\n");

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

async function openTableDoc(page: Page): Promise<Locator> {
  await page.evaluate((c) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/table-multirow-underline.md",
      c,
      "table-multirow-underline.md",
    );
  }, DOC);
  await switchPaneToEdit(page);
  const editor = page.locator(".cm-content");
  await editor.waitFor({ state: "visible", timeout: 10000 });
  await page.waitForTimeout(300);
  return editor;
}

function cell(page: Page, row: number, col: number): Locator {
  return page.locator(`.cm-table td[data-row="${row}"][data-col="${col}"]`);
}

async function readSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const s = (
      window as unknown as Record<string, any>
    ).__biaoyue_store__.getState();
    return s.tabs[s.activeTabId]?.content ?? "";
  });
}

test("多行选区应用下划线：表格不坍塌、不出现裸露 <u> 标记", async ({
  page,
}) => {
  await openTableDoc(page);
  const table = page.locator("table.cm-table").first();
  await expect(table).toBeVisible();
  const headWidthsBefore = await page
    .locator("table.cm-table th")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));

  const a = cell(page, 0, 0);
  const b = cell(page, 2, 1);
  await a.click();
  await page.keyboard.down("Shift");
  await b.click();
  await page.keyboard.up("Shift");
  await expect(page.locator(".cm-table .cm-table-cell-selected")).toHaveCount(
    6,
  );
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible();
  await capsule.locator('.capsule-btn[data-action="format-underline"]').click();
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  await expect(panel).toBeVisible();
  await panel.locator('button[title="手绘马克笔"]').click();

  await expect
    .poll(() => readSource(page))
    .toContain("text-decoration-style:sketch-marker");
  const src = await readSource(page);
  expect(src).not.toContain("&lt;u");

  const visible = await table.innerText();
  expect(visible).not.toContain("<u");
  expect(visible).not.toContain("cm-underline");

  const headWidthsAfter = await page
    .locator("table.cm-table th")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().width));
  for (let i = 0; i < headWidthsBefore.length; i += 1) {
    expect(
      Math.abs(headWidthsAfter[i] - headWidthsBefore[i]),
    ).toBeLessThanOrEqual(2);
    expect(headWidthsAfter[i]).toBeGreaterThan(40);
  }
});
