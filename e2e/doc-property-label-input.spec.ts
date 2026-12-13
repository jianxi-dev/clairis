import { mkdirSync } from "node:fs";
import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * #2409 / #2446 字段名录入框：与标签列轨道同宽 + 框内右侧一键清除。
 *
 * 走 e2e/mocks/tauri-mock.js 注入文档；断言落到真实渲染的输入框宽度、
 * 清除钮矩形与输入框矩形的包含关系，不停留在「元素存在」。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const SHOT_DIR = ".artifacts/2446";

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

/** 截取名称单元格区域，落证据图（QG-5）。 */
async function shotNameCell(page: Page, name: string): Promise<string> {
  mkdirSync(SHOT_DIR, { recursive: true });
  const file = `${SHOT_DIR}/${name}.png`;
  const row = panel(page).locator('[data-key="note"]');
  await row.screenshot({ path: file });
  return file;
}

/** 打开某键的就地改名输入框。 */
async function openRename(page: Page, key: string): Promise<Locator> {
  const row = panel(page).locator(`[data-key="${key}"]`);
  await row.locator('[data-testid="dpb-label"]').click();
  const input = row.locator('[data-testid="dpb-rename-input"]');
  await expect(input).toBeVisible();
  return input;
}

/** 输入框计算宽度与字号（1 汉字 ≈ 1em）。 */
function metrics(input: Locator) {
  return input.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      width: el.getBoundingClientRect().width,
      fontSize: parseFloat(cs.fontSize),
      maxWidth: cs.maxWidth,
    };
  });
}

/** 清除钮矩形是否完整落在输入框矩形内，且右缘距输入框右缘很小。 */
function clearInside(input: Locator, clear: Locator) {
  return Promise.all([input, clear]).then(async ([inp, btn]) => {
    const a = await inp.evaluate((el) => el.getBoundingClientRect().toJSON());
    const b = await btn.evaluate((el) => el.getBoundingClientRect().toJSON());
    return {
      inside:
        b.left >= a.left - 0.5 &&
        b.right <= a.right + 0.5 &&
        b.top >= a.top - 0.5 &&
        b.bottom <= a.bottom + 0.5,
      rightGap: a.right - b.right,
      btnWidth: b.width,
    };
  });
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("#2446 字段名录入框：与标签列轨道同宽、受上限约束、清除保持焦点", async ({
  page,
}) => {
  const input = await openRename(page, "note");
  await expect(input).toBeFocused();

  // 录入框与标签列轨道等宽（8 字基准），且不超过既有最大宽（16em）。
  const base = await metrics(input);
  expect(base.width).toBeGreaterThan(base.fontSize * 7.5);
  expect(base.width).toBeLessThanOrEqual(base.fontSize * 16 + 1);
  await shotNameCell(page, "default-track-width");

  // 清除钮仅编辑态出现。
  const clear = page.locator('[data-testid="dpb-name-clear"]');
  await expect(clear).toHaveCount(1);
  await expect(clear.locator("svg")).toHaveAttribute("data-icon", "close");

  // 输入长名：宽度与标签列一致（不随内容跳变），仍不超上限。
  await input.fill("一个非常长的字段名称用来验证随内容增长".repeat(2));
  const grown = await metrics(input);
  expect(Math.abs(grown.width - base.width)).toBeLessThanOrEqual(2);
  expect(grown.width).toBeLessThanOrEqual(grown.fontSize * 16 + 1);

  // 一键清除：内容清空、焦点仍在输入框、宽度不变。
  await clear.click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
  const cleared = await metrics(input);
  expect(Math.abs(cleared.width - base.width)).toBeLessThanOrEqual(1);
  await shotNameCell(page, "clear-after-add-width-kept");
});

test("#2446 清除钮在录入框内右侧", async ({ page }) => {
  const input = await openRename(page, "note");
  const clear = page.locator('[data-testid="dpb-name-clear"]');
  const geom = await clearInside(input, clear);
  expect(geom.inside).toBe(true);
  // 右缘距输入框右缘 ≤ 8px（spec A-3.3）。
  expect(geom.rightGap).toBeLessThanOrEqual(8);
  expect(geom.rightGap).toBeGreaterThanOrEqual(0);
  await shotNameCell(page, "clear-inside-right");
});

test("#2446 清除后键入新名再清除，宽度仍保持轨道宽不缩窄", async ({
  page,
}) => {
  const input = await openRename(page, "note");
  const clear = page.locator('[data-testid="dpb-name-clear"]');
  const base = await metrics(input);

  await input.fill("临时名字");
  await clear.click();
  await expect(input).toHaveValue("");
  const afterFirst = await metrics(input);
  expect(Math.abs(afterFirst.width - base.width)).toBeLessThanOrEqual(1);

  await input.fill("新名字");
  await clear.click();
  await expect(input).toHaveValue("");
  const afterSecond = await metrics(input);
  expect(Math.abs(afterSecond.width - base.width)).toBeLessThanOrEqual(1);

  // 长名再清除：录入框与标签列等宽，宽度不随内容累积。
  await input.fill("一个非常长的字段名称用来验证随内容增长".repeat(2));
  const grown = await metrics(input);
  expect(Math.abs(grown.width - base.width)).toBeLessThanOrEqual(2);
  await clear.click();
  await expect(input).toHaveValue("");
  const afterGrown = await metrics(input);
  expect(Math.abs(afterGrown.width - base.width)).toBeLessThanOrEqual(1);
  await shotNameCell(page, "grown-then-clear-no-shrink");
});

test("#2446 新增字段：清除后宽度不缩窄", async ({ page }) => {
  const a = panel(page);
  await a.locator('[data-testid="dpb-more"]').hover();
  await page.locator('[data-testid="dpb-menu-add-field"]').click();
  await page
    .locator('[data-testid="dpb-palette-item"][data-type="text"]')
    .click();
  const input = a.locator(
    '[data-key="new-field"] [data-testid="dpb-rename-input"]',
  );
  await expect(input).toBeVisible();
  const base = await metrics(input);
  // 录入框宽度跟随标签列轨道（8 字基准）：不随内容撑宽，进出编辑不跳。
  const row = a.locator('[data-key="new-field"]');
  const trackWidth = await row.evaluate((el) => {
    const tracks = getComputedStyle(el).gridTemplateColumns.split(/\s+/);
    return parseFloat(tracks[2]);
  });
  expect(Math.abs(base.width - trackWidth)).toBeLessThanOrEqual(1);
  expect(base.width).toBeLessThanOrEqual(base.fontSize * 16 + 1);

  await input.fill("新字段名");
  const clear = a.locator('[data-key="new-field"] [data-testid="dpb-name-clear"]');
  await clear.click();
  await expect(input).toHaveValue("");
  const cleared = await metrics(input);
  expect(Math.abs(cleared.width - base.width)).toBeLessThanOrEqual(1);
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
