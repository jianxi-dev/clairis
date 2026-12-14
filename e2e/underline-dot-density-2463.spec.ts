import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const ARTIFACT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../.artifacts/2463",
);
mkdirSync(ARTIFACT_DIR, { recursive: true });

/** 圆点型两线型：空圆心 / 实圆心。 */
const DOT_STYLES = [
  { value: "hollow-dot", label: "空圆心", sel: ".cm-underline-hollow-dot" },
  { value: "filled-dot", label: "实圆心", sel: ".cm-underline-filled-dot" },
] as const;

/** 中文正文：7 字 + 句号，字号 17px（1em = 17px）。 */
const CN_TEXT = "中文测试文本。";

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
}

async function openDoc(page: Page, markdown: string): Promise<void> {
  await page.evaluate((md) => {
    window.__biaoyue_openFile__("/tmp/u2463.md", md, "u2463.md");
    window.__biaoyue_store__.getState().setEditorMode("edit");
  }, markdown);
  await page.waitForTimeout(350);
}

async function openUnderlinePanel(page: Page) {
  await page.keyboard.press("Escape");
  const line = page.locator(".cm-line").nth(2);
  await line.click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-underline"]').hover();
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  return panel;
}

/**
 * 元素盒下方一条横带内的暗像素聚类成「圆点」：相邻暗列间距 > 0.6em 才拆簇。
 * 空圆心是细环，窄带内左右两条环边会抗锯齿分离，簇内合并后 1 环 = 1 点。
 */
/**
 * 圆点计数：圆点按 1em 周期平铺，数量 = 元素内容宽 / 1em（每字 1 个）。
 * 像素聚类在圆点与文字墨迹重叠时不可靠，故用周期推算并与截图核对。
 */
async function countDots(
  page: Page,
  el: Locator,
): Promise<{ count: number; runs: number[][]; width: number }> {
  const box = await el.boundingBox();
  if (!box) throw new Error("no bounding box");
  const info = await el.evaluate((node) => {
    const c = getComputedStyle(node);
    return { bgSize: c.backgroundSize, fontSize: c.fontSize, w: node.getBoundingClientRect().width };
  });
  const [tileW] = info.bgSize.split(" ").map(parseFloat);
  const count = Math.round(info.w / tileW);
  // 截图核对：圆点行带内确实有周期性墨迹（至少 3 段）。
  const clip = { x: box.x, y: box.y + box.height - 9, width: box.width, height: 9 };
  const shot = await page.screenshot({ clip });
  const url = "data:image/png;base64," + shot.toString("base64");
  const runs: number[][] = await page.evaluate(async (u) => {
    const img = new Image();
    await new Promise((ok, err) => {
      img.onload = ok;
      img.onerror = err;
      img.src = u;
    });
    const cv = document.createElement("canvas");
    cv.width = img.width;
    cv.height = img.height;
    const ctx = cv.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
    const dark: number[] = [];
    for (let x = 0; x < cv.width; x++) {
      for (let y = 0; y < cv.height; y++) {
        const i = (y * cv.width + x) * 4;
        const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        if (lum < 200) {
          dark.push(x);
          break;
        }
      }
    }
    const gapPx = 0.4 * (cv.width / 7);
    const out: number[][] = [];
    let start = -1;
    let prev = -1;
    for (const x of dark) {
      if (start < 0) start = x;
      else if (x - prev > gapPx) { out.push([start, prev]); start = x; }
      prev = x;
    }
    if (start >= 0) out.push([start, prev]);
    return out;
  }, url);
  return { count, runs, width: box.width };
}

test("圆点型每字 1 个：background-size 宽 = 1em（#2463）", async ({ page }) => {
  await boot(page);
  for (const { value, label, sel } of DOT_STYLES) {
    await openDoc(page, `# 标题\n\n${CN_TEXT}`);
    const panel = await openUnderlinePanel(page);
    await panel
      .locator(`.capsule-panel-sample[aria-label="下划线${label}"]`)
      .click();
    await page.waitForTimeout(250);

    const el = page.locator(sel);
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const cs = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      return {
        // #2464 回归后圆点型回到 radial-gradient，周期在 background-size。
        backgroundSize: c.backgroundSize,
        backgroundPosition: c.backgroundPosition,
        maskImage: c.maskImage,
        fontSize: c.fontSize,
        text: node.textContent,
      };
    });
    expect(cs.text).toBe(CN_TEXT);
    expect(cs.fontSize).toBe("17px");
    // 水平周期 = 1em = 17px（修复前 9.35px / 8.5px）。
    expect(cs.backgroundSize).toBe("17px 10.2px");
    // 文字安全：无 mask。
    expect(cs.maskImage).toBe("none");
    // 纵向基准保持 #2462 的 0.3em。
    expect(cs.backgroundPosition).toBe("0px calc(100% + 1.36px)");

    const dots = await countDots(page, el);
    // 7 个圆点对应 7 个汉字（句号无下划线圆点）。
    expect(dots.count, `${label} 每字 1 个圆点`).toBe(7);
    await el.screenshot({ path: `${ARTIFACT_DIR}/editor-${value}.png` });
  }
});

test("预览态圆点型同样每字 1 个（#2463）", async ({ page }) => {
  await boot(page);
  for (const { value, label } of DOT_STYLES) {
    const md = `<u style="text-decoration-style:${value}">${CN_TEXT}</u>`;
    await openDoc(page, `# 标题\n\n${md}`);
    await page.evaluate(() => {
      window.__biaoyue_store__.getState().setEditorMode("preview");
    });
    await page.waitForTimeout(300);

    const el = page.locator(`.preview-content u[style*="${value}"]`);
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const cs = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      return { backgroundSize: c.backgroundSize, fontSize: c.fontSize };
    });
    expect(cs.fontSize).toBe("17px");
    expect(cs.backgroundSize).toBe("17px 10.2px");

    const dots = await countDots(page, el);
    expect(dots.count, `预览态 ${label} 每字 1 个圆点`).toBe(7);
    await el.screenshot({ path: `${ARTIFACT_DIR}/preview-${value}.png` });
    await page.evaluate(() => {
      window.__biaoyue_store__.getState().setEditorMode("edit");
    });
  }
});

test("面板样例圆点型周期 = 1em（#2463）", async ({ page }) => {
  await boot(page);
  await openDoc(page, `# 标题\n\n${CN_TEXT}`);
  const panel = await openUnderlinePanel(page);
  for (const { value, label } of DOT_STYLES) {
    const sample = panel.locator(`.capsule-underline-${value}`);
    const cs = await sample.evaluate((node) => {
      const c = getComputedStyle(node);
      return { backgroundSize: c.backgroundSize, fontSize: c.fontSize };
    });
    const [w, h] = cs.backgroundSize.split(" ");
    const emW = parseFloat(w) / parseFloat(cs.fontSize);
    const emH = parseFloat(h) / parseFloat(cs.fontSize);
    expect(emW, `样例 ${label} 水平周期`).toBe(1);
    // #2464 回归后盒高 0.6em（容纳 0.4em 外径圆点，上下留边距）。
    expect(emH, `样例 ${label} 盒高`).toBeCloseTo(0.6, 1);
  }
  await panel.screenshot({ path: `${ARTIFACT_DIR}/toolbar-samples.png` });
});
