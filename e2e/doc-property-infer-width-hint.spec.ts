import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2446 / #2447 三处回归：
 * 1. 联系类字段（网址 / 邮箱 / 电话）按值形状推断类型，重开后类型图标正确；
 * 2. 字段名录入框宽度与标签列显示宽度一致（右缘不跳）；
 * 3. 多选值区不渲染「点击编辑」提示（标签 / 列表不变）。
 *
 * 走 e2e/mocks/tauri-mock.js 注入文档，断言落到真实渲染的计算宽度与属性。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const SHOT_DIR = ".artifacts/docprop-quick";

async function record(page: Page, state: string): Promise<void> {
  mkdirSync(SHOT_DIR, { recursive: true });
  const file = path.join(SHOT_DIR, `${state}.png`);
  await page.screenshot({ path: file });
  const manifest = path.join(SHOT_DIR, "state-coverage.json");
  let states: Array<Record<string, string>> = [];
  try {
    states = JSON.parse(readFileSync(manifest, "utf8")).states ?? [];
  } catch {
    states = [];
  }
  states = states.filter((s) => s.state !== state);
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion: "passed",
    recorded_at: new Date().toISOString(),
  });
  writeFileSync(
    manifest,
    `${JSON.stringify({ task: "docprop-quick", states }, null, 2)}\n`,
  );
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  content: string,
  docPath = "/Users/test/infer-width-hint.md",
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "属性.md");
    },
    { path: docPath, content },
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

/** 类型图标概念键（svg data-icon）。 */
async function typeIcon(page: Page, key: string): Promise<string> {
  const row = panel(page).locator(`[data-key="${key}"]`);
  return (await row
    .locator('[data-testid="dpb-type"] svg, .dpb-type-ro svg')
    .first()
    .getAttribute("data-icon"))!;
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("#2447 网址 / 邮箱 / 电话按值形状推断类型，重开图标正确", async ({
  page,
}) => {
  const doc = `---
title: 联系字段
site: https://example.com/docs
mail: foo@bar.com
tel: +86 138-0000-0000
plain: 普通文本
---
# 正文
`;
  await openDoc(page, doc);
  await setMode(page, "edit");

  expect(await typeIcon(page, "site")).toBe("fieldUrl");
  expect(await typeIcon(page, "mail")).toBe("fieldEmail");
  expect(await typeIcon(page, "tel")).toBe("fieldPhone");
  expect(await typeIcon(page, "plain")).toBe("text");

  // 重开（模拟 reload）：重新注入同一文档，类型应仍按值推断。
  await openDoc(page, doc, "/Users/test/infer-width-hint.md");
  await setMode(page, "edit");
  expect(await typeIcon(page, "site")).toBe("fieldUrl");
  expect(await typeIcon(page, "mail")).toBe("fieldEmail");
  expect(await typeIcon(page, "tel")).toBe("fieldPhone");
  await record(page, "01-url-type-after-reopen");
});

test("#2446 字段名录入框宽度与标签显示宽度一致（右缘差 ≤2px）", async ({
  page,
}) => {
  const doc = `---
title: 宽度
短名: 值
一个比较长的字段名称: 值
---
# 正文
`;
  await openDoc(page, doc);
  await setMode(page, "edit");

  for (const key of ["短名", "一个比较长的字段名称"]) {
    const row = panel(page).locator(`[data-key="${key}"]`);
    const label = row.locator('[data-testid="dpb-label"]');
    const labelBox = (await label.boundingBox())!;
    await label.click();
    const input = row.locator('[data-testid="dpb-rename-input"]');
    await expect(input).toBeVisible();
    const inputBox = (await input.boundingBox())!;
    const diff = Math.abs(inputBox.width - labelBox.width);
    expect(diff).toBeLessThanOrEqual(2);
    await record(page, `02-label-width-${key === "短名" ? "short" : "long"}`);
    await page.keyboard.press("Escape");
  }
});

test("#2447 多选值区无「点击编辑」提示，标签 / 列表保留", async ({ page }) => {
  const doc = `---
title: 提示
checks:
  - 乙
  - 丙
labels:
  - 甲
---
# 正文
`;
  await openDoc(page, doc);
  await setMode(page, "edit");

  // 多选：显式选成 multiselect（存量字段）。
  const checks = panel(page).locator('[data-key="checks"]');
  await checks.locator('[data-testid="dpb-type"]').click();
  await page
    .locator('[data-testid="dpb-type-menu"] [data-type="multiselect"]')
    .click();
  const msHint = await checks
    .locator('[data-testid="dpb-chip-value"]')
    .getAttribute("title");
  expect(msHint ?? null).toBeNull();
  await record(page, "03-multiselect-no-hint");

  // 标签：title 保留「点击编辑」。
  const labels = panel(page).locator('[data-key="labels"]');
  const tagHint = await labels
    .locator('[data-testid="dpb-chip-value"]')
    .getAttribute("title");
  expect(tagHint).toBe("点击编辑");
});
