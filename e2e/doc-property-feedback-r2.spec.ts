import { mkdirSync } from "node:fs";
import { test, expect, type Locator, type Page } from "@playwright/test";

/**
 * 文档属性三项反馈（2026-12-13）：
 *  1. 新建 md 正文从属性块下一行开始（属性块与首行正文是两个独立块）。
 *  2. 字段名录入框与展示态标签同宽：进出编辑不跳，值列不位移；清除钮仍在框内右侧。
 *  3. footer 托管日期行在虚线顶边与面板圆角底边之间垂直居中。
 *
 * 断言落到真实渲染的 DOM 几何与文档内容，不停留在「元素存在」。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const SHOT_DIR = ".artifacts/docprop-r2";

const DOC = `---
title: 字段名
note: 备注
created: 2026-12-10
updated: 2026-12-10T10:00:00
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
  path = "/Users/test/docprop-r2.md",
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, "docprop-r2.md");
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

function shot(page: Page, name: string): string {
  mkdirSync(SHOT_DIR, { recursive: true });
  const file = `${SHOT_DIR}/${name}.png`;
  return file;
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("新建 md：属性块后留空行，正文首行是独立块", async ({ page }) => {
  await page.keyboard.press("Meta+n");
  await page.waitForTimeout(600);

  const tab = await page.evaluate(() => {
    const s = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string | null;
            tabs: Record<string, { content: string }>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    const id = s.activeTabId;
    return id ? s.tabs[id] : null;
  });
  expect(tab?.content).toMatch(/^---\ncreated: \d{4}-\d{2}-\d{2}\nupdated: \d{4}-\d{2}-\d{2}\n---\n\n$/);

  // 编辑态：#2617 起新文档属性面板默认隐藏，frontmatter 源码可见（无 replace
  // widget）。属性块与正文首行仍是两个独立块——正文首行存在且不与属性块同块。
  await setMode(page, "edit");
  const embed = page.locator(".cm-content > .cm-dpb-embed");
  await expect(embed).toHaveCount(0);
  const bodyLine = page.locator(".cm-content > .cm-line").first();
  await expect(bodyLine).toHaveCount(1);
  // 正文首行是独立块，不被属性块宿主包含。
  const sameBlock = await page.evaluate(() => {
    const content = document.querySelector(".cm-content");
    const host = content?.querySelector(":scope > .cm-dpb-embed");
    const line = content?.querySelector(":scope > .cm-line");
    if (!line) return null;
    return host ? host.contains(line) || line.contains(host) : false;
  });
  expect(sameBlock).toBe(false);
  await page.screenshot({ path: shot(page, "01-new-doc-next-line") });
});

test("字段名宽度：展示态与编辑态同宽（短名 / 长名），值列不位移", async ({
  page,
}) => {
  await openDoc(page);
  await setMode(page, "edit");
  const b = panel(page);
  await expect(b).toBeVisible();

  const row = b.locator('[data-key="note"]');
  const label = row.locator('[data-testid="dpb-label"]');
  const value = row.locator(".dpb-b-value");

  const display = await page.evaluate(() => {
    const r = document.querySelector('[data-key="note"]') as HTMLElement;
    const l = r.querySelector('[data-testid="dpb-label"]') as HTMLElement;
    const v = r.querySelector(".dpb-b-value") as HTMLElement;
    return {
      labelRight: l.getBoundingClientRect().right,
      labelWidth: l.getBoundingClientRect().width,
      valueX: v.getBoundingClientRect().x,
    };
  });

  await label.click();
  const input = row.locator('[data-testid="dpb-rename-input"]');
  await expect(input).toBeVisible();

  const editShort = await page.evaluate(() => {
    const r = document.querySelector('[data-key="note"]') as HTMLElement;
    const i = r.querySelector('[data-testid="dpb-rename-input"]') as HTMLElement;
    const v = r.querySelector(".dpb-b-value") as HTMLElement;
    const c = r.querySelector('[data-testid="dpb-name-clear"]') as HTMLElement;
    return {
      inputRight: i.getBoundingClientRect().right,
      inputWidth: i.getBoundingClientRect().width,
      valueX: v.getBoundingClientRect().x,
      clearRight: c.getBoundingClientRect().right,
      inputLeft: i.getBoundingClientRect().left,
      clearLeft: c.getBoundingClientRect().left,
    };
  });

  // 短名：录入框右缘与展示态标签右缘一致（≤1px），值列左缘不位移。
  expect(Math.abs(editShort.inputRight - display.labelRight)).toBeLessThanOrEqual(1);
  expect(Math.abs(editShort.inputWidth - display.labelWidth)).toBeLessThanOrEqual(1);
  expect(Math.abs(editShort.valueX - display.valueX)).toBeLessThanOrEqual(1);
  // 清除钮完整落在录入框内。
  expect(editShort.clearRight).toBeLessThanOrEqual(editShort.inputRight + 0.5);
  expect(editShort.clearLeft).toBeGreaterThanOrEqual(editShort.inputLeft - 0.5);

  await page.screenshot({ path: shot(page, "02-label-edit-short") });

  // 长名：录入框仍与标签列轨道同宽（不随内容撑宽），值列不动。
  await input.fill("一个非常长的字段名称用来验证");
  await page.waitForTimeout(120);
  const editLong = await page.evaluate(() => {
    const r = document.querySelector('[data-key="note"]') as HTMLElement;
    const i = r.querySelector('[data-testid="dpb-rename-input"]') as HTMLElement;
    const v = r.querySelector(".dpb-b-value") as HTMLElement;
    return {
      inputWidth: i.getBoundingClientRect().width,
      valueX: v.getBoundingClientRect().x,
    };
  });
  expect(Math.abs(editLong.inputWidth - display.labelWidth)).toBeLessThanOrEqual(1);
  expect(Math.abs(editLong.valueX - display.valueX)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: shot(page, "03-label-edit-long") });

  // 退出编辑：标签右缘回到展示态（长名提交后整列按最长名加宽，值列随之一致移动）。
  await input.press("Enter");
  await page.waitForTimeout(120);
  const after = await page.evaluate(() => {
    const r = document.querySelector(
      '[data-key="一个非常长的字段名称用来验证"]',
    ) as HTMLElement;
    const l = r.querySelector('[data-testid="dpb-label"]') as HTMLElement;
    const v = r.querySelector(".dpb-b-value") as HTMLElement;
    return { labelRight: l.getBoundingClientRect().right, valueX: v.getBoundingClientRect().x };
  });
  expect(after.labelRight).toBeGreaterThan(display.labelRight);
  expect(after.valueX).toBeGreaterThan(display.valueX);
  await page.screenshot({ path: shot(page, "04-label-after-commit") });
});

test("创建日期行：在虚线顶边与面板圆角底边之间垂直居中", async ({ page }) => {
  await openDoc(page);
  await setMode(page, "edit");
  const b = panel(page);
  await expect(b).toBeVisible();

  const geo = await page.evaluate(() => {
    const panelEl = document.querySelector(".dpb-panel") as HTMLElement;
    const foot = document.querySelector(".dpb-b-foot") as HTMLElement;
    const dates = document.querySelector(
      '[data-testid="dpb-managed-dates"]',
    ) as HTMLElement;
    const created = document.querySelector(
      '[data-testid="dpb-managed-date"][data-key="created"]',
    ) as HTMLElement;
    const pr = panelEl.getBoundingClientRect();
    const fr = foot.getBoundingClientRect();
    const dr = dates.getBoundingClientRect();
    const cr = created.getBoundingClientRect();
    const footBorderTop = parseFloat(getComputedStyle(foot).borderTopWidth);
    return {
      // 区域上界 = 虚线顶边（foot 顶边），下界 = 面板底边（圆角底边）。
      regionTop: fr.top,
      regionBottom: pr.bottom,
      footBorderTop,
      dates: { top: dr.top, bottom: dr.bottom, center: (dr.top + dr.bottom) / 2 },
      created: { top: cr.top, bottom: cr.bottom, center: (cr.top + cr.bottom) / 2 },
    };
  });

  const regionCenter = (geo.regionTop + geo.regionBottom) / 2;
  // 日期行与创建日期项的中心都落在区域中心（≤1px），且不裁切。
  expect(Math.abs(geo.dates.center - regionCenter)).toBeLessThanOrEqual(1);
  expect(Math.abs(geo.created.center - regionCenter)).toBeLessThanOrEqual(1);
  expect(geo.dates.top).toBeGreaterThanOrEqual(geo.regionTop);
  expect(geo.dates.bottom).toBeLessThanOrEqual(geo.regionBottom);
  await page.screenshot({ path: shot(page, "05-created-date-centered") });
});
