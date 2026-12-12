import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const CAPSULE = '[data-testid="selection-capsule"]';

async function boot(page: Page, body: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((text) => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_openFile__("/tmp/inline-marks-cjk.md", text, "inline-marks-cjk.md");
    win.__biaoyue_store__.getState().setEditorMode("edit");
    win.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  }, body);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

function content(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const state = store.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
}

/** 目标行的渲染文本与内容 span 的计算样式。 */
function lineStyles(page: Page, lineIndex: number) {
  return page.evaluate((i) => {
    const line = document.querySelectorAll<HTMLElement>(".cm-editor .cm-line")[i];
    if (!line) return null;
    const strong = line.querySelector<HTMLElement>(".cm-strong");
    const em = line.querySelector<HTMLElement>(".cm-em");
    if (!strong && !em) {
      return {
        text: line.textContent ?? "",
        hasStrong: false,
        hasEm: false,
        weight: null,
        style: null,
      };
    }
    const target = em ?? strong!;
    const cs = getComputedStyle(target);
    return {
      text: line.textContent ?? "",
      hasStrong: !!strong,
      hasEm: !!em,
      weight: cs.fontWeight,
      style: cs.fontStyle,
    };
  }, lineIndex);
}

test("字面 ***先把*** 渲染为粗斜体且无残留星号", async ({ page }) => {
  await boot(page, "***先把***");
  await expect.poll(() => content(page)).toBe("***先把***");

  const info = await lineStyles(page, 0);
  expect(info).not.toBeNull();
  expect(info!.text).toBe("先把");
  expect(info!.text).not.toContain("*");
  expect(info!.hasStrong).toBe(true);
  expect(info!.hasEm).toBe(true);
  expect(Number(info!.weight)).toBe(700);
  expect(info!.style).toBe("italic");
});

test("工具条先斜体后加粗：写出 **_先把_** 且渲染无星号", async ({ page }) => {
  await boot(page, "先把");
  await page.locator(".cm-line").nth(0).click({ clickCount: 3 });
  const capsule = page.locator(CAPSULE);
  await expect(capsule).toBeVisible({ timeout: 3000 });

  await capsule.locator('[data-action="format-italic"]').click();
  await expect.poll(() => content(page)).toBe("*先把*");
  await capsule.locator('[data-action="format-bold"]').click();
  await expect.poll(() => content(page)).toBe("**_先把_**");

  const info = await lineStyles(page, 0);
  expect(info!.text).toBe("先把");
  expect(info!.text).not.toContain("*");
  expect(info!.hasStrong).toBe(true);
  expect(info!.hasEm).toBe(true);
  expect(Number(info!.weight)).toBe(700);
  expect(info!.style).toBe("italic");
});

test("工具条先加粗后斜体：同样渲染为粗斜体且无星号", async ({ page }) => {
  await boot(page, "先把");
  await page.locator(".cm-line").nth(0).click({ clickCount: 3 });
  const capsule = page.locator(CAPSULE);
  await expect(capsule).toBeVisible({ timeout: 3000 });

  await capsule.locator('[data-action="format-bold"]').click();
  await expect.poll(() => content(page)).toBe("**先把**");
  await capsule.locator('[data-action="format-italic"]').click();
  await expect.poll(() => content(page)).toBe("**_先把_**");

  const info = await lineStyles(page, 0);
  expect(info!.text).toBe("先把");
  expect(info!.text).not.toContain("*");
  expect(info!.hasStrong).toBe(true);
  expect(info!.hasEm).toBe(true);
  expect(Number(info!.weight)).toBe(700);
  expect(info!.style).toBe("italic");
});

test("不回归：**粗** / *斜* / ~~删~~ 各自渲染", async ({ page }) => {
  await boot(page, "**粗**\n\n*斜*\n\n~~删~~");
  await expect.poll(() => content(page)).toBe("**粗**\n\n*斜*\n\n~~删~~");

  const lines = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".cm-editor .cm-line")].map(
      (line) => ({
        text: line.textContent ?? "",
        hasStrong: !!line.querySelector(".cm-strong"),
        hasEm: !!line.querySelector(".cm-em"),
        hasStrike: !!line.querySelector(".cm-strikethrough"),
      }),
    ),
  );
  const bold = lines.find((l) => l.text.includes("粗"));
  expect(bold).toBeDefined();
  expect(bold!.hasStrong).toBe(true);
  expect(bold!.hasEm).toBe(false);

  const italic = lines.find((l) => l.text.includes("斜"));
  expect(italic).toBeDefined();
  expect(italic!.hasStrong).toBe(false);
  expect(italic!.hasEm).toBe(true);

  const strike = lines.find((l) => l.text.includes("删"));
  expect(strike).toBeDefined();
  expect(strike!.hasStrike).toBe(true);
});
