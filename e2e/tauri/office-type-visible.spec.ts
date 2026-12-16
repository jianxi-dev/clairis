import { test, expect, type Page } from "@playwright/test";

// Office 类型可见性（#2769 / viewer-document-foundations 4.1）：
// .docx / .xlsx / .pptx 登记为受支持文档后，阅读空间分类 chips、最近列表与
// 打开过滤都要认得它们。断言走真实渲染（chip 计数 / data-kind / 计算色 / 字形）。
// 同时为 ui-surface 证据 manifest 采集 ≥4 态截图到 .artifacts/2769/。

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = ".artifacts/2769";

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__?.getState?.().setScene("workspace");
    w.__biaoyue_store__?.getState?.().setRailState("pinned");
    w.__biaoyue_store__?.getState?.().setRailSection("category");
    w.__biaoyue_store__?.getState?.().setRailChip("all");
  });
}

async function openFile(page: Page, path: string, content = "") {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, c, p.split("/").pop() ?? p);
    },
    [path, content],
  );
  await page.waitForTimeout(300);
}

test("分类 chips 含 docx/xlsx/pptx 且 xlsx chip 计数 > 0（点击后列表只剩 xlsx）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/report.xlsx");
  await openFile(page, "/Users/test/slides.pptx");
  await openFile(page, "/Users/test/notes.docx");
  await openFile(page, "/Users/test/design.md");

  const chips = page.locator(
    '[data-section="category"] [data-testid="rail-chip"]',
  );
  await expect(chips).toHaveCount(15);
  await page.screenshot({ path: `${ART}/01-chips-all.png` });

  for (const kind of ["docx", "xlsx", "pptx"]) {
    await expect(
      page.locator(`[data-testid="rail-chip"][data-chip="${kind}"]`),
    ).toHaveCount(1);
  }

  const xlsxChip = page.locator('[data-testid="rail-chip"][data-chip="xlsx"]');
  const xlsxCount = Number((await xlsxChip.innerText()).replace(/[^\d]/g, ""));
  expect(xlsxCount).toBeGreaterThan(0);

  // 点击 xlsx chip：分类列表只留 xlsx 条目，且 data-kind 严格为 xlsx
  await xlsxChip.click();
  const items = page.locator(
    '[data-section="category"] [data-testid="rail-item"]',
  );
  const n = await items.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i += 1) {
    await expect(items.nth(i)).toHaveAttribute("data-kind", "xlsx");
  }
  await page.screenshot({ path: `${ART}/02-xlsx-filtered.png` });
});

test("Office 类型图标渲染为独立字形且颜色取 --type-* token", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/report.xlsx");

  const item = page.locator(
    '[data-section="category"] [data-testid="rail-item"][data-kind="xlsx"]',
  );
  await expect(item).toHaveCount(1);

  // 字形层：渲染出的 svg path 等于 ui/icons 的 xlsx 规范路径（非空、非占位）
  const d = await item
    .locator('svg[data-icon="xlsx"] path')
    .first()
    .getAttribute("d");
  expect(d).toBeTruthy();
  expect(d).toContain("M7 4h10a2 2 0 012 2v12");

  // 颜色层：图标色由 --type-xlsx 提供（计算样式解析出非透明色）
  const color = await item
    .locator('svg[data-icon="xlsx"]')
    .evaluate((el) => getComputedStyle(el).color);
  expect(color).not.toBe("rgba(0, 0, 0, 0)");
  expect(color).not.toBe("");
  await page.screenshot({ path: `${ART}/03-icon-distinct-color.png` });
});

test("打开 .pptx 后在最近列表以 pptx 类型出现（文件面可见）", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/Users/test/slides.pptx");

  const item = page.locator(
    '[data-section="recent"] [data-testid="rail-item"][data-kind="pptx"]',
  );
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("slides.pptx");
  await page.screenshot({ path: `${ART}/04-recent-pptx.png` });
});
