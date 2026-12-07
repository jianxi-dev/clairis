import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { openMarkdownInEdit } from "./helpers/ui-probe";

const ART = ".artifacts/2230";
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");
const DOC = "> [!NOTE] 标题\n> 正文";

test.beforeEach(() => {
  mkdirSync(ART, { recursive: true });
});

/** 断言通过后截图，并把该态记进 state-coverage.json（QG-5 manifest）。 */
function shot(page: Page, name: string, state: string): Promise<string> {
  const file = path.join(ART, `${name}.png`);
  return page.screenshot({ path: file }).then(() => {
    execFileSync(
      EVIDENCE,
      [
        "record-state",
        ART,
        "--state",
        state,
        "--screenshot",
        `.artifacts/2230/${name}.png`,
        "--assertion",
        "passed",
      ],
      { stdio: "ignore" },
    );
    return file;
  });
}

/** 菜单节点是否未挂载（QG-4：浮层类断言到「未挂载」，不停在 count>0）。 */
async function expectNoMenus(page: Page): Promise<void> {
  await expect(page.locator('[data-testid="callout-color-bar"]')).toHaveCount(0);
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(0);
  await expect(page.locator(".mdb-block-handle-menu")).toHaveCount(0);
  await expect(page.locator(".cm-add-grid, .cm-add-list")).toHaveCount(0);
}

/** 点击标注标题空白区（头部右端，标题文字之外）。 */
async function clickTitleBlank(page: Page): Promise<void> {
  const header = page.locator(".cm-callout-header").first();
  const box = (await header.boundingBox())!;
  const x = box.x + box.width - 8;
  const y = box.y + box.height / 2;
  // 证明点击点确实落在标题文字之外（否则测的是标题而非空白区）。
  const title = page.locator(".cm-callout-title").first();
  const titleBox = (await title.boundingBox())!;
  expect(x).toBeGreaterThan(titleBox.x + titleBox.width);
  await page.mouse.click(x, y);
}

test("点击标注标题空白区不再弹出任何菜单", async ({ page }) => {
  const probe: string[] = [];
  page.on("console", (msg) => {
    const text = msg.text();
    if (text.includes("[callout-bar]")) probe.push(text);
  });
  await openMarkdownInEdit(page, DOC, "callout-title-blank-2230");
  const card = page.locator(".cm-callout").first();
  await expect(card).toBeVisible();

  await clickTitleBlank(page);
  await page.waitForTimeout(300);

  await expectNoMenus(page);
  // AGENTS.md 硬约定：证明 isCalloutControl 分支真的被执行（control=true）。
  expect(probe.length).toBeGreaterThan(0);
  expect(probe.some((line) => line.includes("control=true"))).toBe(true);
  await shot(page, "01-title-blank-no-menu", "title-blank-click");
});

test("点击标注正文仍弹出颜色浮条（回归锁定）", async ({ page }) => {
  await openMarkdownInEdit(page, DOC, "callout-title-blank-2230");
  const card = page.locator(".cm-callout").first();
  await expect(card).toBeVisible();

  const body = card.locator(".cm-callout-content").first();
  await body.click();
  await expect(
    page.locator('[data-testid="callout-color-bar"]'),
  ).toBeVisible({ timeout: 3000 });
  await shot(page, "02-body-click-color-bar", "body-click");
});

test("点击标注标题文字打开行内标题编辑器", async ({ page }) => {
  await openMarkdownInEdit(page, DOC, "callout-title-blank-2230");
  const card = page.locator(".cm-callout").first();
  await expect(card).toBeVisible();

  const title = card.locator(".cm-callout-title").first();
  await title.click();
  const input = page.locator('[data-testid="cm-callout-title-editor"]');
  await expect(input).toBeVisible({ timeout: 3000 });
  await expect(input).toHaveValue("标题");
  await shot(page, "03-title-click-editor", "title-click");
});

test("点击标注外部正文不弹颜色浮条", async ({ page }) => {
  await openMarkdownInEdit(page, `${DOC}\n\n正文`, "callout-title-blank-2230");
  const card = page.locator(".cm-callout").first();
  await expect(card).toBeVisible();

  await page.locator(".cm-line").last().click();
  await page.waitForTimeout(300);
  await expect(
    page.locator('[data-testid="callout-color-bar"]'),
  ).toHaveCount(0);
  await shot(page, "04-outside-click-no-bar", "non-callout-click");
});
