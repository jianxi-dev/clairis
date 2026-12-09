import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

/** 临时探针元素上 CSS 变量的解析值（等值判据，不复制像素值）。 */
function resolveToken(page: Page, token: string): Promise<string> {
  return page.evaluate((name) => {
    const el = document.createElement("div");
    el.style.borderTopColor = `var(${name})`;
    document.body.appendChild(el);
    const v = getComputedStyle(el).borderTopColor;
    el.remove();
    return v;
  }, token);
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/outline.md",
      "# 第一章\n\n正文\n\n## 小节\n\n更多正文\n",
      "outline",
    );
    window.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.waitForSelector('[data-testid="outline-btn"]', {
    timeout: 10000,
  });
}

test.describe("大纲浮层边框（ui-polish-batch6 11.1；outline-separation 修订）", () => {
  test("未钉住与钉住态均 1px --app-border-strong", async ({ page }) => {
    await boot(page);
    await page.getByTestId("outline-btn").hover();
    const panel = page.getByTestId("outline-menu");
    await expect(panel).toBeVisible();

    // outline-separation：未钉住态也收边，颜色取 --app-border-strong。
    const unpinned = await panel.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return { width: cs.borderTopWidth, color: cs.borderTopColor };
    });
    expect(unpinned.width).toBe("1px");
    expect(unpinned.color).toBe(await resolveToken(page, "--app-border-strong"));
    expect(
      await page
        .getByTestId("outline-btn")
        .evaluate((el) => getComputedStyle(el).borderTopWidth),
    ).toBe("0px");

    await page.getByTestId("outline-btn").click();
    await expect(panel).toHaveAttribute("data-pinned", "true");
    const pinned = await panel.evaluate((el) => {
      const cs = window.getComputedStyle(el);
      return { width: cs.borderTopWidth, color: cs.borderTopColor };
    });
    expect(pinned.width).toBe("1px");
    expect(pinned.color).toBe(await resolveToken(page, "--app-border-strong"));
    expect(
      await page
        .getByTestId("outline-btn")
        .evaluate((el) => getComputedStyle(el).borderTopWidth),
    ).toBe("1px");
  });
});

test("大纲按钮右缘与栏目更多按钮右缘对齐", async ({ page }) => {
  await boot(page);
  const gap = await page.evaluate(() => {
    const outline = document.querySelector('[data-testid="outline-btn"]')!;
    const more = document.querySelector('[data-testid="pane-menu-button"]')!;
    return (
      more.getBoundingClientRect().right - outline.getBoundingClientRect().right
    );
  });
  expect(Math.abs(gap)).toBeLessThanOrEqual(1);
  expect(
    await page
      .locator(".biaoyue-outline")
      .evaluate((el) => getComputedStyle(el).right),
  ).toBe("4px");
});
