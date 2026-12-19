import { test, expect, type Page } from "@playwright/test";

/**
 * editor-feedback-1219 / 6.1（对账 #10）：
 * 取消相邻页签之间的 32px 间距（改为 0px），保留页签内边距，窄窗不重叠不溢出。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(page: Page, p: string): Promise<void> {
  await page.evaluate((file) => {
    const w = window as unknown as {
      __biaoyue_openFile__: (
        path: string,
        content: string,
        title: string,
      ) => void;
    };
    w.__biaoyue_openFile__(file, `# ${file}\n\n内容。`, "doc");
  }, p);
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("相邻页签间距为 0px 且窄窗不重叠", async ({ page }) => {
  await openFile(page, "/tmp/zero-gap/alpha.md");
  await openFile(page, "/tmp/zero-gap/beta.md");
  await openFile(page, "/tmp/zero-gap/gamma.md");
  const strip = page.locator(".tab-strip").first();
  await expect(strip.locator("[data-tab-id]")).toHaveCount(3);

  const gapCss = await strip.evaluate((el) => getComputedStyle(el).columnGap);
  expect(gapCss).toBe("0px");

  const rects = await strip.locator("[data-tab-id]").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        left: r.left,
        right: r.right,
        paddingLeft: parseFloat(cs.paddingLeft),
      };
    }),
  );
  for (let i = 1; i < rects.length; i += 1) {
    expect(Math.abs(rects[i].left - rects[i - 1].right)).toBeLessThanOrEqual(1);
  }
  expect(rects[0].paddingLeft).toBeGreaterThan(0);

  // 窗格变窄：同比例收缩、无重叠、无横向溢出。
  await page.setViewportSize({ width: 520, height: 800 });
  await expect
    .poll(() => strip.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    .toBe(true);
  const narrow = await strip.locator("[data-tab-id]").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, width: r.width };
    }),
  );
  for (let i = 1; i < narrow.length; i += 1) {
    expect(narrow[i].width).toBeGreaterThan(0);
    expect(narrow[i].left).toBeGreaterThanOrEqual(narrow[i - 1].right - 0.5);
  }

  // 取消选中某页签后间距仍为 0px（无残留）。
  await strip.locator("[data-tab-id]").first().click();
  const after = await strip
    .locator("[data-tab-id]")
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
  for (let i = 1; i < after.length; i += 1) {
    expect(Math.abs(after[i].left - after[i - 1].right)).toBeLessThanOrEqual(1);
  }
});
