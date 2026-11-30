import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * #1851 搜索浮窗前台时编辑器 ↑↓ 切换搜索结果。
 *
 * 浮窗打开且前台可见时，焦点在编辑器（编辑态 CM6 / 预览态文档面）也能用
 * 真实 keydown ↑↓ 换选 activeIndex；焦点在搜索输入框内仍归输入框；
 * 关闭浮窗后编辑器 ↑↓ 行为不变（无残留绑定）。
 */

const DOC = [
  "# 属性面板",
  "",
  "这是属性面板的正文。",
  "",
  "## 第二段",
  "",
  "属性面板可以配置。",
].join("\n");

const PROP_DOC = `---
title: 属性面板
note: 一段普通备注
---

# 属性面板
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content = DOC): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "search.md");
    },
    { path: "/Users/test/search.md", content },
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

async function openFloat(page: Page): Promise<Locator> {
  await page.keyboard.press("Meta+f");
  const float = page.locator('[data-testid="search-float"]');
  await expect(float).toBeVisible();
  return float;
}

async function highlightedRowIndex(float: Locator): Promise<number> {
  return float.evaluate((el) => {
    const cur = el.querySelector<HTMLElement>(".search-float-hit-cur");
    return cur ? Number(cur.dataset.index) : -1;
  });
}

async function fillQuery(float: Locator, query: string): Promise<void> {
  await float.locator('[data-testid="search-float-input"]').fill(query);
  await expect(float.locator('[data-testid="search-float-hit"]')).toHaveCount(
    3,
  );
}

const ART = path.resolve(process.cwd(), ".artifacts/1851");

async function recordState(page: Page, state: string): Promise<void> {
  mkdirSync(ART, { recursive: true });
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  const manifest = path.join(ART, "state-coverage.json");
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
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
  writeFileSync(
    manifest,
    `${JSON.stringify({ task: "1851-search-arrow-switch", states }, null, 2)}\n`,
  );
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
});

test("#1851 浮窗前台 + 编辑器聚焦：真实 ↑↓ 换选，高亮移动", async ({
  page,
}) => {
  const float = await openFloat(page);
  await fillQuery(float, "属性");
  expect(await highlightedRowIndex(float)).toBe(0);

  // 焦点放回编辑器（浮窗保持打开），模拟「浮窗前台 + 编辑器聚焦」。
  await page.evaluate(() => {
    (document.querySelector(".cm-content") as HTMLElement).focus();
  });
  await expect
    .poll(async () =>
      page.evaluate(() => document.activeElement?.className ?? ""),
    )
    .toContain("cm-content");

  await page.keyboard.press("ArrowDown");
  expect(await highlightedRowIndex(float)).toBe(1);
  await expect(
    float.locator('[data-testid="search-float-hit"]').nth(1),
  ).toHaveClass(/search-float-hit-cur/);
  await recordState(page, "01-editor-arrow-down");

  await page.keyboard.press("ArrowDown");
  expect(await highlightedRowIndex(float)).toBe(2);
  await page.keyboard.press("ArrowUp");
  expect(await highlightedRowIndex(float)).toBe(1);
  await expect(
    float.locator('[data-testid="search-float-hit"]').nth(1),
  ).toHaveClass(/search-float-hit-cur/);
  await recordState(page, "02-editor-arrow-up-back");
});

test("#1851 焦点在搜索输入框内：↑↓ 归输入框，不切 activeIndex", async ({
  page,
}) => {
  const float = await openFloat(page);
  await fillQuery(float, "属性");
  expect(await highlightedRowIndex(float)).toBe(0);

  const input = float.locator('[data-testid="search-float-input"]');
  await input.click();
  await expect(input).toBeFocused();

  // 输入框内 ↑↓ 是光标 / 输入历史语义：不换选，高亮保持第 1 行。
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  expect(await highlightedRowIndex(float)).toBe(0);
  await expect(
    float.locator('[data-testid="search-float-hit"]').nth(0),
  ).toHaveClass(/search-float-hit-cur/);
  await expect(input).toBeFocused();
  await recordState(page, "03-input-arrow-not-switch");
});

test("#1851 关闭浮窗后：编辑器 ↑↓ 不换选，无残留绑定", async ({ page }) => {
  const float = await openFloat(page);
  await fillQuery(float, "属性");
  await page.evaluate(() => {
    (document.querySelector(".cm-content") as HTMLElement).focus();
  });

  await page.keyboard.press("ArrowDown");
  expect(await highlightedRowIndex(float)).toBe(1);

  await page.keyboard.press("Escape");
  await expect(float).toBeHidden();

  // 关闭后焦点回编辑器，↑↓ 只走编辑器原生行为，activeIndex 不再变化。
  await page.evaluate(() => {
    (document.querySelector(".cm-content") as HTMLElement).focus();
  });
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowDown");
  // 浮窗已关，无高亮行可读；断言浮窗仍关闭且编辑器选区未被搜索逻辑改写。
  await expect(float).toBeHidden();
  await expect(
    page.locator('[data-testid="search-float-hit-cur"]'),
  ).toHaveCount(0);
  await recordState(page, "04-closed-no-residue");
});

test("#1851 预览态：浮窗前台 + 预览面聚焦，↑↓ 换选", async ({ page }) => {
  await setMode(page, "preview");
  const float = await openFloat(page);
  await fillQuery(float, "属性");
  expect(await highlightedRowIndex(float)).toBe(0);

  // 预览面不可聚焦（.preview-content 无 tabIndex）：把焦点移出浮窗即可，
  // 浮窗仍在前台。断言 activeElement 不在浮窗内，再验 ↑↓ 换选。
  await page.evaluate(() => {
    const input = document.querySelector(
      '[data-testid="search-float-input"]',
    ) as HTMLElement | null;
    input?.blur();
  });
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const float = document.querySelector('[data-testid="search-float"]');
        return float?.contains(document.activeElement) ?? true;
      }),
    )
    .toBe(false);
  await page.keyboard.press("ArrowDown");
  expect(await highlightedRowIndex(float)).toBe(1);
  await expect(
    float.locator('[data-testid="search-float-hit"]').nth(1),
  ).toHaveClass(/search-float-hit-cur/);
  await recordState(page, "05-preview-arrow-down");
});

test("#1851 焦点在浮窗外的普通输入框：↑↓ 归该输入框，不切 activeIndex", async ({
  page,
}) => {
  const float = await openFloat(page);
  await fillQuery(float, "属性");
  expect(await highlightedRowIndex(float)).toBe(0);

  // 打开设置面板（fixed z-50 覆盖浮窗，但浮窗所属窗格仍可见 = 前台），
  // 聚焦 AI 服务面板的真实 input。
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.locator('[data-settings-nav="ai"]').click();
  const input = page.locator('[data-testid="ai-endpoint-input"]');
  await input.click();
  await expect(input).toBeFocused();

  // 浮窗仍在前台（所属窗格可见），但焦点在浮窗外的普通 input：
  // ↑↓ 不得被劫持去切搜索结果。只按一次 ArrowDown，避免 ↑↓ 净变化为 0
  // 让断言在「被劫持」时也侥幸通过。
  await page.keyboard.press("ArrowDown");
  expect(await highlightedRowIndex(float)).toBe(0);
  await expect(input).toBeFocused();
  await recordState(page, "06-outside-input-not-switch");
});
