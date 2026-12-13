import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const BLOCK_DOC = ["# 标题", "", "第一段正文", "", "第二段正文", ""].join("\n");

async function boot(page: Page, doc: string, toolbar?: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(
    ([body, tb]) => {
      const store = (window as unknown as Record<string, any>)
        .__biaoyue_store__;
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        "/tmp/submenu-centering.md",
        body,
        "submenu-centering.md",
      );
      store.getState().setEditorMode("edit");
      if (tb) {
        (
          window as unknown as Record<string, any>
        ).__biaoyue_editor_store__
          .getState()
          .setConfig({ selectionToolbar: tb });
      }
    },
    [doc, toolbar ?? ""],
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function hoverHandle(page: Page, lineIndex: number) {
  const line = page.locator(".cm-line").nth(lineIndex);
  const box = (await line.boundingBox())!;
  const content = await page.evaluate(() => {
    const rect = (
      document.querySelector(".cm-content") as HTMLElement
    ).getBoundingClientRect();
    return { left: rect.left, width: rect.width };
  });
  await page.mouse.move(
    Math.max(box.x, content.left + content.width * 0.1),
    box.y + box.height / 2,
  );
  const handle = page.locator(
    '[data-testid="block-handle"].cm-block-handle-visible',
  );
  await expect(handle).toHaveCount(1, { timeout: 3000 });
  await handle.hover();
  await expect(page.locator('[data-testid="block-menu"]')).toBeVisible({
    timeout: 3000,
  });
}

test("块菜单二级面板与触发行垂直居中；chevron 与图标水平居中", async ({
  page,
}) => {
  await boot(page, BLOCK_DOC);
  await hoverHandle(page, 2);
  const row = page.locator('[data-testid="block-menu-align"]');
  await row.hover();
  const panel = page.locator('[data-testid="block-menu-align-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  const m = await page.evaluate(() => {
    const r = (
      document.querySelector(
        '[data-testid="block-menu-align"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const p = (
      document.querySelector(
        '[data-testid="block-menu-align-panel"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const chev = (
      document.querySelector(
        '[data-testid="block-menu-align"] .cm-block-menu-chevron',
      ) as HTMLElement
    ).getBoundingClientRect();
    const ico = (
      document.querySelector(
        '[data-testid="block-menu-align"] .cm-block-menu-icon',
      ) as HTMLElement
    ).getBoundingClientRect();
    return {
      rowC: r.top + r.height / 2,
      panelC: p.top + p.height / 2,
      chevC: chev.left + chev.width / 2,
      icoC: ico.left + ico.width / 2,
    };
  });
  expect(Math.abs(m.panelC - m.rowC)).toBeLessThanOrEqual(2);
  expect(Math.abs(m.chevC - m.icoC)).toBeLessThanOrEqual(2);
});

test("胶囊二级面板在按钮下方且水平中心 = 按钮中心", async ({ page }) => {
  await boot(page, "# 标题\n\n正文。", "capsule");
  await page.locator(".cm-line").nth(1).click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  const btn = capsule.locator('.capsule-btn[data-action="align"]');
  await btn.hover();
  const panel = page.locator('[data-testid="capsule-align-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  await page.waitForFunction(() => {
    const el = document.querySelector(
      '[data-testid="capsule-align-panel"]',
    ) as HTMLElement | null;
    return !!el && el.style.left !== "" && el.style.top !== "";
  });
  const m = await page.evaluate(() => {
    const b = (
      document.querySelector(
        '.capsule-btn[data-action="align"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const p = (
      document.querySelector(
        '[data-testid="capsule-align-panel"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    return {
      bC: b.left + b.width / 2,
      pC: p.left + p.width / 2,
      bBottom: b.bottom,
      pTop: p.top,
    };
  });
  expect(Math.abs(m.pC - m.bC)).toBeLessThanOrEqual(1);
  expect(m.pTop).toBeGreaterThanOrEqual(m.bBottom);
});

test("三角在图标右缘、中线对齐图标中线；开合切换 ▼/▲", async ({
  page,
}) => {
  await boot(page, "# 标题\n\n正文。", "capsule");
  await page.locator(".cm-line").nth(1).click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  const btn = capsule.locator('.capsule-btn[data-action="align"]');

  // 三角由 JS 按图标矩形写入内联 left/top。产品侧首帧同步定位，但根节点此刻
  // 可能尚未布局（读到 0 矩形 → 退化值），rAF 会纠正；等连续两帧几何一致再量，
  // 避免读到纠正前的过渡值（#2364 的 5px 抖动）。
  await page.waitForFunction(() => {
    const btn = document.querySelector(
      '.capsule-btn[data-action="align"]',
    ) as HTMLElement | null;
    const ico = document.querySelector(
      '.capsule-btn[data-action="align"] .capsule-btn-icon',
    ) as HTMLElement | null;
    const caret = document.querySelector(
      '.capsule-btn[data-action="align"] .capsule-caret',
    ) as HTMLElement | null;
    if (!btn || !ico || !caret) return false;
    const cr = caret.getBoundingClientRect();
    const ir = ico.getBoundingClientRect();
    const w = (window as unknown as Record<string, number>).__caretProbe ?? 0;
    const key = `${cr.right.toFixed(2)}|${(cr.top + cr.height / 2).toFixed(2)}|${ir.right.toFixed(2)}|${(ir.top + ir.height / 2).toFixed(2)}`;
    const prev = (window as unknown as Record<string, string>).__caretPrev;
    (window as unknown as Record<string, string>).__caretPrev = key;
    (window as unknown as Record<string, number>).__caretProbe = prev === key ? w + 1 : 1;
    return prev === key && w + 1 >= 2;
  });

  const closed = await page.evaluate(() => {
    const b = (
      document.querySelector(
        '.capsule-btn[data-action="align"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const ico = (
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-btn-icon',
      ) as HTMLElement
    ).getBoundingClientRect();
    const caret = (
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-caret',
      ) as HTMLElement
    ).getBoundingClientRect();
    const cs = getComputedStyle(
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-caret',
      ) as HTMLElement,
    );
    return {
      caretRight: caret.right,
      iconRight: ico.right,
      caretCY: caret.top + caret.height / 2,
      iconCY: ico.top + ico.height / 2,
      borderBottom: cs.borderBottomWidth,
      borderTop: cs.borderTopWidth,
      btnLeft: b.left,
    };
  });
  expect(Math.abs(closed.caretRight - closed.iconRight)).toBeLessThanOrEqual(3);
  expect(Math.abs(closed.caretCY - closed.iconCY)).toBeLessThanOrEqual(1);
  expect(parseFloat(closed.borderBottom)).toBeGreaterThan(0);
  expect(parseFloat(closed.borderTop)).toBe(0);

  await btn.hover();
  const panel = page.locator('[data-testid="capsule-align-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  await page.waitForFunction(() => {
    const p = document.querySelector(
      '[data-testid="capsule-align-panel"]',
    ) as HTMLElement | null;
    const c = document.querySelector(
      '.capsule-btn[data-action="align"] .capsule-caret',
    ) as HTMLElement | null;
    return (
      !!p &&
      p.style.left !== "" &&
      p.style.top !== "" &&
      !!c &&
      c.style.left !== "" &&
      c.style.top !== ""
    );
  });
  await page.waitForFunction(() => {
    const ico = document.querySelector(
      '.capsule-btn[data-action="align"] .capsule-btn-icon',
    ) as HTMLElement | null;
    const caret = document.querySelector(
      '.capsule-btn[data-action="align"] .capsule-caret',
    ) as HTMLElement | null;
    if (!ico || !caret) return false;
    const cr = caret.getBoundingClientRect();
    const ir = ico.getBoundingClientRect();
    const w = (window as unknown as Record<string, number>).__caretProbe2 ?? 0;
    const key = `${cr.right.toFixed(2)}|${(cr.top + cr.height / 2).toFixed(2)}|${ir.right.toFixed(2)}|${(ir.top + ir.height / 2).toFixed(2)}`;
    const prev = (window as unknown as Record<string, string>).__caretPrev2;
    (window as unknown as Record<string, string>).__caretPrev2 = key;
    (window as unknown as Record<string, number>).__caretProbe2 = prev === key ? w + 1 : 1;
    return prev === key && w + 1 >= 2;
  });
  const open = await page.evaluate(() => {
    const ico = (
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-btn-icon',
      ) as HTMLElement
    ).getBoundingClientRect();
    const caret = (
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-caret',
      ) as HTMLElement
    ).getBoundingClientRect();
    const cs = getComputedStyle(
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-caret',
      ) as HTMLElement,
    );
    return {
      caretRight: caret.right,
      iconRight: ico.right,
      caretCY: caret.top + caret.height / 2,
      iconCY: ico.top + ico.height / 2,
      borderBottom: cs.borderBottomWidth,
      borderTop: cs.borderTopWidth,
    };
  });
  expect(Math.abs(open.caretRight - open.iconRight)).toBeLessThanOrEqual(3);
  expect(Math.abs(open.caretCY - open.iconCY)).toBeLessThanOrEqual(1);
  expect(parseFloat(open.borderTop)).toBeGreaterThan(0);
  expect(parseFloat(open.borderBottom)).toBe(0);
});

test("近底部触发时面板翻到按钮上方，三角仍在图标", async ({ page }) => {
  const longDoc = [
    "# 标题",
    "",
    ...Array.from({ length: 80 }, (_, i) => `第 ${i} 行正文`),
    "",
  ].join("\n");
  await boot(page, longDoc, "capsule");
  await page.locator(".cm-line").nth(78).click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  const btn = capsule.locator('.capsule-btn[data-action="align"]');
  await btn.hover();
  const panel = page.locator('[data-testid="capsule-align-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  await page.waitForFunction(() => {
    const el = document.querySelector(
      '[data-testid="capsule-align-panel"]',
    ) as HTMLElement | null;
    return !!el && el.style.left !== "" && el.style.top !== "";
  });
  const m = await page.evaluate(() => {
    const b = (
      document.querySelector(
        '.capsule-btn[data-action="align"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const p = (
      document.querySelector(
        '[data-testid="capsule-align-panel"]',
      ) as HTMLElement
    ).getBoundingClientRect();
    const caret = (
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-caret',
      ) as HTMLElement
    ).getBoundingClientRect();
    const ico = (
      document.querySelector(
        '.capsule-btn[data-action="align"] .capsule-btn-icon',
      ) as HTMLElement
    ).getBoundingClientRect();
    return {
      bTop: b.top,
      pTop: p.top,
      pBottom: p.bottom,
      caretRight: caret.right,
      iconRight: ico.right,
      caretCY: caret.top + caret.height / 2,
      iconCY: ico.top + ico.height / 2,
    };
  });
  expect(m.pBottom).toBeLessThanOrEqual(m.bTop);
  expect(Math.abs(m.caretRight - m.iconRight)).toBeLessThanOrEqual(3);
  expect(Math.abs(m.caretCY - m.iconCY)).toBeLessThanOrEqual(1);
});
