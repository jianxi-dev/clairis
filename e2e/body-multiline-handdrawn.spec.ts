import { test, expect, type Page } from "@playwright/test";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

// 用户反馈：正文文字多行设置手绘 / 马克笔线型时只有首行和末行有下划线，中间行缺失。
const LONG =
  "先把这份稿子拆成一张分层全景图，再给结构化整理。时间菲利克斯福建省索拉卡福建省数量肯定封建势力蓝山咖啡，先把这份稿子拆成一张分层全景图，再给结构化整理。时间菲利克斯福建省索拉卡福建省数量肯定封建势力蓝山咖啡，先把这份稿子拆成一张分层全景图，再给结构化整理。";
const DOC = [
  "# 标题",
  "",
  `<u style="text-decoration-style:sketch-marker;text-decoration-color:#20b2aa;--u-color:#20b2aa">${LONG}</u>`,
  "",
  `<u style="text-decoration-style:sketch-pencil;text-decoration-color:#20b2aa;--u-color:#20b2aa">${LONG}</u>`,
].join("\n");

async function boot(page: Page, mode: "edit" | "preview"): Promise<void> {
  await page.setViewportSize({ width: 820, height: 640 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ({ md, mode }) => {
      const win = window as unknown as Record<string, any>;
      win.__biaoyue_openFile__(
        "/tmp/body-multiline-handdrawn.md",
        md,
        "body.md",
      );
      win.__biaoyue_store__.getState().setEditorMode(mode);
    },
    { md: DOC, mode },
  );
  await page.waitForTimeout(450);
}

/** 统计元素截图里青绿色手绘线的行簇数量（每个视觉行至少一条）。 */
async function tealWaveBands(page: Page, selector: string): Promise<number> {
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
        let teal = 0;
        for (let x = 0; x < width; x += 1) {
          const i = (y * width + x) * 4;
          const r = data[i]!;
          const g = data[i + 1]!;
          const b = data[i + 2]!;
          // 线色 #20b2aa：青绿通道显著高于红通道；深灰正文不满足。
          if (g > 120 && b > 120 && g - r > 45 && b - r > 45) teal += 1;
        }
        active.push(teal > Math.max(4, width * 0.04));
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

test("编辑态正文多行：手绘铅笔 / 马克笔每行都画，不只首末行", async ({
  page,
}) => {
  await boot(page, "edit");
  for (const style of ["sketch-marker", "sketch-pencil"] as const) {
    const sel = `.cm-line span.cm-underline-${style}`;
    const el = page.locator(sel);
    await expect(el).toHaveCount(1);
    const info = await el.evaluate((node) => {
      const cs = getComputedStyle(node);
      return {
        rects: node.getClientRects().length,
        background: cs.backgroundImage,
        after: getComputedStyle(node, "::after").content,
      };
    });
    expect(info.rects).toBeGreaterThanOrEqual(3);
    expect(info.background).toContain("radial-gradient");
    expect(info.after).toBe("none");
    expect(await tealWaveBands(page, sel)).toBeGreaterThanOrEqual(3);
  }
});

test("预览态正文多行：手绘铅笔 / 马克笔每行都画", async ({ page }) => {
  await boot(page, "preview");
  for (const style of ["sketch-marker", "sketch-pencil"] as const) {
    const sel = `.preview-content u.u-underline-${style}`;
    const el = page.locator(sel);
    await expect(el).toHaveCount(1);
    const info = await el.evaluate((node) => {
      const cs = getComputedStyle(node);
      return {
        rects: node.getClientRects().length,
        background: cs.backgroundImage,
        after: getComputedStyle(node, "::after").content,
      };
    });
    expect(info.rects).toBeGreaterThanOrEqual(3);
    expect(info.background).toContain("radial-gradient");
    expect(info.after).toBe("none");
    expect(await tealWaveBands(page, sel)).toBeGreaterThanOrEqual(3);
  }
});
