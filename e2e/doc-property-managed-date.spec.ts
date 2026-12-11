import { test, expect, type Page } from "@playwright/test";

/**
 * #2404 托管日期样式（doc-property-batch23 / 1.1）真实浏览器用例。
 *
 * footer 托管日期值 SHALL 斜体渲染，日期后 SHALL 带下角标 C（创建）/ M（修改），
 * SHALL NOT 出现「创建」「修改」汉字。走 e2e/mocks/tauri-mock.js 注入文档，
 * 断言落到计算样式（font-style）与 sub 文本，不停留在「元素存在」。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `---
title: 托管日期样式
created: 2026-11-14
updated: 2026-11-15T10:30:00
note: 备注
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content = DOC): Promise<void> {
  await page.evaluate((c) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/Users/test/managed-date.md", c, "managed-date.md");
  }, content);
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("#2404 托管日期值斜体 + 下角标 C/M，不含「创建 / 修改」汉字", async ({
  page,
}) => {
  await openDoc(page);
  const panel = page.locator('[data-testid="dpb-b"]');
  await expect(panel).toBeVisible();

  const dates = panel.locator('[data-testid="dpb-managed-dates"]');
  await expect(dates).toBeVisible();

  const created = dates.locator(
    '[data-testid="dpb-managed-date"][data-key="created"]',
  );
  const updated = dates.locator(
    '[data-testid="dpb-managed-date"][data-key="updated"]',
  );

  // 下角标文本：C（创建）/ M（修改）
  await expect(created.locator("sub.dpb-date-sub")).toHaveText("C");
  await expect(updated.locator("sub.dpb-date-sub")).toHaveText("M");

  // 日期值文本（斜体载体）
  await expect(created.locator(".dpb-date-value")).toHaveText("2026-11-14");
  await expect(updated.locator(".dpb-date-value")).toHaveText("2026-11-15");

  // 斜体：计算样式 font-style 为 italic
  await expect(created.locator(".dpb-date-value")).toHaveCSS(
    "font-style",
    "italic",
  );
  await expect(updated.locator(".dpb-date-value")).toHaveCSS(
    "font-style",
    "italic",
  );

  // 不含汉字「创建」「修改」
  await expect(dates).not.toContainText("创建");
  await expect(dates).not.toContainText("修改");

  // 只读：无输入框
  await expect(dates.locator("input, textarea")).toHaveCount(0);
});

/** 读计算样式数值（px / 关键字），供字号与斜体断言。 */
async function cssMetrics(loc: ReturnType<Page["locator"]>) {
  return loc.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      fontSize: parseFloat(cs.fontSize),
      fontStyle: cs.fontStyle,
    };
  });
}

test("#2449 托管日期字号与标题同档；C/M 角标缩小一档且斜体（预览/编辑一致）", async ({
  page,
}) => {
  const measure = async () => {
    const b = page.locator('[data-testid="dpb-b"]');
    const title = b.locator(".dpb-b-title");
    const created = b.locator(
      '[data-testid="dpb-managed-date"][data-key="created"]',
    );
    return {
      title: await cssMetrics(title),
      date: await cssMetrics(created.locator(".dpb-date-value")),
      sub: await cssMetrics(created.locator("sub.dpb-date-sub")),
    };
  };

  // 混合文档（用户字段 + 托管日期）：面板展开，footer 可见。
  await openDoc(page);
  const preview = await measure();
  // 日期字号 == 标题字号（≤0.1px）。
  expect(Math.abs(preview.date.fontSize - preview.title.fontSize)).toBeLessThanOrEqual(0.1);
  // 角标严格小于日期，且斜体。
  expect(preview.sub.fontSize).toBeLessThan(preview.date.fontSize);
  expect(preview.sub.fontStyle).toBe("italic");

  // 编辑模式：同一口径，无模式切换残留差异。
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  });
  const edit = await measure();
  expect(edit.date.fontSize).toBe(preview.date.fontSize);
  expect(edit.title.fontSize).toBe(preview.title.fontSize);
  expect(edit.sub.fontSize).toBeLessThan(edit.date.fontSize);
  expect(edit.sub.fontStyle).toBe("italic");
});
