import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2409 字段名录入框：默认 8 汉字起宽 + 编辑态一键清除。
 *
 * 走 e2e/mocks/tauri-mock.js 注入文档；断言落到真实渲染的输入框宽度与焦点，
 * 不停留在「元素存在」。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `---
title: 字段名
note: 备注
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  content = DOC,
  path = "/Users/test/label-input.md",
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "字段名.md");
    },
    { path, content },
  );
}

async function setMode(page: Page, mode: "preview" | "edit" | "source") {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m as "preview" | "edit" | "source");
  }, mode);
}

function panel(page: Page): Locator {
  return page.locator('[data-testid="dpb-b"]');
}

/** 打开某键的就地改名输入框。 */
async function openRename(page: Page, key: string): Promise<Locator> {
  const row = panel(page).locator(`[data-key="${key}"]`);
  await row.locator('[data-testid="dpb-label"]').click();
  const input = row.locator('[data-testid="dpb-rename-input"]');
  await expect(input).toBeVisible();
  return input;
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("#2409 字段名录入框：8 汉字起宽、随内容增长受上限、一键清除保持焦点", async ({
  page,
}) => {
  const input = await openRename(page, "note");
  await expect(input).toBeFocused();

  const metrics = () =>
    input.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        width: el.getBoundingClientRect().width,
        fontSize: parseFloat(cs.fontSize),
        maxWidth: cs.maxWidth,
      };
    });

  // 起宽 ≈ 8 个汉字（1 汉字 ≈ 1em），容差半字。
  const base = await metrics();
  expect(base.width).toBeGreaterThan(base.fontSize * 7.5);
  expect(base.width).toBeLessThan(base.fontSize * 8.5);

  // 清除钮仅编辑态出现。
  const clear = page.locator('[data-testid="dpb-name-clear"]');
  await expect(clear).toHaveCount(1);
  await expect(clear.locator("svg")).toHaveAttribute("data-icon", "close");

  // 输入长名：宽度增大且不超过既有最大宽（16em）。
  await input.fill("一个非常长的字段名称用来验证随内容增长".repeat(2));
  const grown = await metrics();
  expect(grown.width).toBeGreaterThan(base.width + 1);
  expect(grown.width).toBeLessThanOrEqual(grown.fontSize * 16 + 1);

  // 一键清除：内容清空、焦点仍在输入框、宽度回落到 8 汉字起宽。
  await clear.click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  const cleared = await metrics();
  expect(cleared.width).toBeGreaterThan(cleared.fontSize * 7.5);
  expect(cleared.width).toBeLessThan(cleared.fontSize * 8.5);
  expect(cleared.width).toBeLessThan(grown.width - 1);
});

test("#2409 清除后键入新名仍可用，Esc 取消不写回", async ({ page }) => {
  const input = await openRename(page, "note");
  await input.fill("临时名字");
  await page.locator('[data-testid="dpb-name-clear"]').click();
  await expect(input).toHaveValue("");

  await input.fill("新名字");
  await expect(input).toHaveValue("新名字");
  await input.press("Escape");
  await expect(page.locator('[data-testid="dpb-rename-input"]')).toHaveCount(0);
  await expect(
    panel(page).locator('[data-key="note"] [data-testid="dpb-label"]'),
  ).toHaveText("note");
});

test("#2409 预览态不渲染字段名录入框与清除钮", async ({ page }) => {
  await setMode(page, "preview");
  await expect(page.locator('[data-testid="dpb-rename-input"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="dpb-name-clear"]')).toHaveCount(0);
});
