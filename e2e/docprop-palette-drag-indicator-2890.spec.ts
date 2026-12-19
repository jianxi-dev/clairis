import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDatesDoc(
  page: Page,
  content: string,
  path: string,
): Promise<void> {
  await page.evaluate(
    ({ p, c }) =>
      (window as any).__biaoyue_openFile__(p, c, p.split("/").pop()),
    { p: path, c: content },
  );
  await page.evaluate(() =>
    (window as any).__biaoyue_store__.getState().setEditorMode("edit"),
  );
  await page.waitForTimeout(350);
}

async function openPalette(page: Page): Promise<void> {
  const zone = page.locator('[data-testid="dpb-reveal-zone"]');
  if (await zone.count()) {
    await zone.hover();
    const tri = page.locator(
      '[data-testid="dpb-b"] [data-testid="dpb-fold-triangle"]',
    );
    if (await tri.count()) await tri.click();
  }
  const more = page.locator('[data-testid="dpb-b"] [data-testid="dpb-more"]');
  await more.hover();
  await page.locator('[data-testid="dpb-menu-add-field"]').click();
  await expect(page.locator('[data-testid="dpb-field-palette"]')).toBeVisible();
}

async function dragPaletteToFieldArea(
  page: Page,
  type: string,
): Promise<{
  panel: { x: number; y: number; width: number; height: number };
  pickerBottom: number;
  lineTop: number;
  beforeKeys: string[];
  afterKeys: string[];
}> {
  const panel = page.locator('[data-testid="dpb-b"]');
  const pb = (await panel.boundingBox())!;
  const pickerBox = (await page
    .locator('[data-testid="dpb-field-palette"]')
    .boundingBox())!;
  const beforeKeys = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="dpb-b"] [data-row-id]')].map(
      (e) => e.getAttribute("data-row-id") ?? "",
    ),
  );
  const item = page.locator(
    `[data-testid="dpb-palette-item"][data-type="${type}"]`,
  );
  const ib = (await item.boundingBox())!;
  const tx = pb.x + pb.width / 2;
  const ty = Math.min(pb.y + pb.height - 8, pickerBox.y + pickerBox.height + 6);
  await page.mouse.move(ib.x + ib.width / 2, ib.y + ib.height / 2);
  await page.mouse.down();
  await page.mouse.move(tx, ty, { steps: 8 });
  const line = page.locator('[data-testid="dpb-drop-line"]');
  await expect(line).toBeVisible({ timeout: 3000 });
  const lb = (await line.boundingBox())!;
  await page.mouse.up();
  await page.waitForTimeout(250);
  const afterKeys = await page.evaluate(() =>
    [...document.querySelectorAll('[data-testid="dpb-b"] [data-row-id]')].map(
      (e) => e.getAttribute("data-row-id") ?? "",
    ),
  );
  return {
    panel: pb,
    pickerBottom: pickerBox.y + pickerBox.height,
    lineTop: lb.y,
    beforeKeys,
    afterKeys,
  };
}

test("[#2890] 空字段/仅标签时从字段选择区拖入新字段，插入标识线落在字段区而非面板顶部", async ({
  page,
}) => {
  await boot(page);
  // 1) 完全没有用户字段（仅托管日期）：拖入第一个字段。
  await openDatesDoc(
    page,
    "---\ncreated: 2026-11-14\nupdated: 2026-11-15\n---\n\n# 正文",
    "/tmp/2890-empty.md",
  );
  await openPalette(page);
  const first = await dragPaletteToFieldArea(page, "text");
  expect(first.beforeKeys).toEqual([]);
  expect(first.lineTop).toBeGreaterThanOrEqual(first.pickerBottom - 2);
  expect(first.lineTop).toBeGreaterThan(first.panel.y + 60);
  expect(first.afterKeys.length).toBe(1);

  // 2) 只有标签字段（tags 不参与行拖拽）：拖入第二个字段时仍按 tags 行定位。
  await openDatesDoc(
    page,
    "---\ntags:\n  - 甲\ncreated: 2026-11-14\nupdated: 2026-11-15\n---\n\n# 正文",
    "/tmp/2890-tags.md",
  );
  await openPalette(page);
  const second = await dragPaletteToFieldArea(page, "tags");
  expect(second.beforeKeys).toEqual(["tags"]);
  const tagsBox = (await page
    .locator('[data-testid="dpb-b"] [data-row-id="tags"]')
    .boundingBox())!;
  expect(
    Math.abs(second.lineTop - (tagsBox.y + tagsBox.height)),
  ).toBeLessThanOrEqual(3);
  expect(second.lineTop).toBeGreaterThan(second.panel.y + 60);
  expect(second.afterKeys.length).toBe(2);
});
