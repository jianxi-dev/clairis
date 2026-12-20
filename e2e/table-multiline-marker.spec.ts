import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = [
  "<!-- table-widths: 15,45,20,20 -->",
  "| 分区 | 设置项 | 现状 | 动作 |",
  "| --- | --- | --- | --- |",
  '| 主页与启动 | <u style="text-decoration-style:sketch-marker;text-decoration-color:#2f7df6;--u-color:#2f7df6">默认主页（BR-22 已有）；新建页签显示（初始页/固定页）；启动时行为（三选一）</u> | 默认主页已交付；其余新增 | 新增 |',
].join("\n");

async function boot(page: Page): Promise<void> {
  await page.setViewportSize({ width: 900, height: 700 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((md) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/table-multiline-marker.md",
      md,
      "table-multiline-marker.md",
    );
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("preview");
  }, DOC);
  await page.waitForTimeout(450);
}

/** 统计一段元素截图里蓝色马克笔横线的行簇数量（每个视觉行应至少一条）。 */
async function blueWaveBands(page: Page, selector: string): Promise<number> {
  const shot = await page.locator(selector).screenshot();
  return page.evaluate(
    async (bytes) => {
      const blob = new Blob([new Uint8Array(bytes)], { type: "image/png" });
      const bmp = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bmp.width;
      canvas.height = bmp.height;
      const ctx = canvas.getContext("2d")!;
      ctx.drawImage(bmp, 0, 0);
      const { data, width, height } = ctx.getImageData(
        0,
        0,
        bmp.width,
        bmp.height,
      );
      const active: boolean[] = [];
      for (let y = 0; y < height; y += 1) {
        let blue = 0;
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          const r = data[i]!;
          const g = data[i + 1]!;
          const b = data[i + 2]!;
          // 线色 #2f7df6：蓝色显著高于红/绿；文字是深灰不满足。
          if (b > 180 && b - r > 70 && b - g > 30) blue += 1;
        }
        active.push(blue > Math.max(4, width * 0.08));
      }
      let bands = 0;
      let inBand = false;
      for (const row of active) {
        if (row && !inBand) bands += 1;
        inBand = row;
      }
      return bands;
    },
    [...shot],
  );
}

test("预览态表格多行单元格：手绘马克笔波浪线每行都画，不只末行", async ({
  page,
}) => {
  await boot(page);
  const u = page.locator(".preview-content table u.u-underline-sketch-marker");
  await expect(u).toHaveCount(1);
  const info = await u.evaluate((node) => {
    const cs = getComputedStyle(node);
    const after = getComputedStyle(node, "::after");
    return {
      rects: node.getClientRects().length,
      background: cs.backgroundImage,
      after: after.content,
    };
  });
  expect(info.rects).toBeGreaterThanOrEqual(2);
  expect(info.background).toContain("radial-gradient");
  expect(info.after).toBe("none");
  expect(
    await blueWaveBands(
      page,
      ".preview-content table u.u-underline-sketch-marker",
    ),
  ).toBeGreaterThanOrEqual(2);
});

test("编辑态表格多行单元格：手绘马克笔波浪线每行都画", async ({ page }) => {
  await boot(page);
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  });
  await page.waitForTimeout(450);
  const u = page.locator(
    ".cm-table td .cm-table-cell-text u.cm-underline-sketch-marker",
  );
  await expect(u).toHaveCount(1);
  const info = await u.evaluate((node) => {
    const cs = getComputedStyle(node);
    return {
      rects: node.getClientRects().length,
      background: cs.backgroundImage,
      after: getComputedStyle(node, "::after").content,
    };
  });
  expect(info.rects).toBeGreaterThanOrEqual(2);
  expect(info.background).toContain("radial-gradient");
  expect(info.after).toBe("none");
  expect(
    await blueWaveBands(
      page,
      ".cm-table td .cm-table-cell-text u.cm-underline-sketch-marker",
    ),
  ).toBeGreaterThanOrEqual(2);
});
