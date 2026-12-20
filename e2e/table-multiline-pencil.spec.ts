import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

// 用户反馈：表格单元格多行文字选手绘线时，线只在最后一行出现（与马克笔同根因）。
const DOC = [
  "<!-- table-widths: 14,46,20,20 -->",
  "| 模块 | 已实现内容 | 依据 | 状态 |",
  "| --- | --- | --- | --- |",
  '| 安全组织 | <u style="text-decoration-style:sketch-pencil;text-decoration-color:#18c5c5;--u-color:#18c5c5">单位法人、联系人、变更单、组长/副组长（现单人、支持多人）、管理处处长/处长/成员</u> | [1]-[13] | 已搭 |',
].join("\n");

async function boot(page: Page, mode: "preview" | "edit"): Promise<void> {
  await page.setViewportSize({ width: 1000, height: 760 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ({ md, mode }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(
        "/tmp/table-multiline-pencil.md",
        md,
        "pencil.md",
      );
      win.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { md: DOC, mode },
  );
  await page.waitForTimeout(450);
}

/** 统计元素截图里青色手绘铅笔线的行簇数量（每个视觉行至少一条）。 */
async function cyanWaveBands(page: Page, selector: string): Promise<number> {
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
        let cyan = 0;
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          const r = data[i]!;
          const g = data[i + 1]!;
          const b = data[i + 2]!;
          // 线色 #18c5c5：青绿通道显著高于红通道；深灰文字不满足。
          if (g > 140 && b > 140 && g - r > 45 && b - r > 45) cyan += 1;
        }
        active.push(cyan > Math.max(4, width * 0.06));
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

test("预览态表格多行单元格：手绘铅笔波浪线每行都画，不只末行", async ({
  page,
}) => {
  await boot(page, "preview");
  const u = page.locator(".preview-content table u.u-underline-sketch-pencil");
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
    await cyanWaveBands(
      page,
      ".preview-content table u.u-underline-sketch-pencil",
    ),
  ).toBeGreaterThanOrEqual(2);
});

test("编辑态表格多行单元格：手绘铅笔波浪线每行都画", async ({ page }) => {
  await boot(page, "edit");
  const u = page.locator(
    ".cm-table td .cm-table-cell-text u.cm-underline-sketch-pencil",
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
    await cyanWaveBands(
      page,
      ".cm-table td .cm-table-cell-text u.cm-underline-sketch-pencil",
    ),
  ).toBeGreaterThanOrEqual(2);
});
