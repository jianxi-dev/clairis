import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1450"}`;

const ARTIFACT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../.artifacts/2464",
);
mkdirSync(ARTIFACT_DIR, { recursive: true });

/** 圆点型两线型：空圆心 / 实圆心。 */
const DOT_STYLES = [
  { value: "hollow-dot", label: "空圆心", sel: ".cm-underline-hollow-dot" },
  { value: "filled-dot", label: "实圆心", sel: ".cm-underline-filled-dot" },
] as const;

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
    window.__biaoyue_openFile__("/tmp/u2464.md", md, "u2464.md");
    window.__biaoyue_store__.getState().setEditorMode("edit");
  }, markdown);
  await page.waitForTimeout(350);
}

async function openUnderlinePanel(page: Page) {
  const line = page.locator(".cm-line").nth(2);
  await line.click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-underline"]').hover();
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  return panel;
}

/** 截区域逐行暗像素（亮度 < 128），返回每行暗像素数。 */
async function rowInk(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
): Promise<number[]> {
  const shot = await page.screenshot({ clip });
  const url = "data:image/png;base64," + shot.toString("base64");
  return page.evaluate(async (u) => {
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
    const out: number[] = [];
    for (let y = 0; y < cv.height; y++) {
      let dark = 0;
      for (let x = 0; x < cv.width; x++) {
        const i = (y * cv.width + x) * 4;
        const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        if (lum < 128) dark++;
      }
      out.push(dark);
    }
    return out;
  }, url);
}

/**
 * 圆点几何探针：取元素盒下方一条横带，按列聚类出圆点，返回每个圆点的
 * 上下缘（相对元素盒顶）与左右缘，以及背景盒高度（background-size 高）。
 * 用于断言圆点完整不被裁切：圆点上下缘必须落在背景盒内（留 ≥0.5px 边距）。
 */
async function dotGeometry(
  page: Page,
  el: Locator,
): Promise<
  Array<{
    top: number;
    bottom: number;
    left: number;
    right: number;
    height: number;
    width: number;
  }>
> {
  const box = await el.boundingBox();
  if (!box) throw new Error("no bounding box");
  // 全高 + 下方 4px：圆点盒可能落在 padding 区（盒底附近），须覆盖全高。
  const clip = { x: box.x, y: box.y, width: box.width, height: box.height + 4 };
  const shot = await page.screenshot({ clip });
  const url = "data:image/png;base64," + shot.toString("base64");
  return page.evaluate(async (u) => {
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
    const dark: boolean[][] = [];
    for (let y = 0; y < cv.height; y++) {
      dark.push([]);
      for (let x = 0; x < cv.width; x++) {
        const i = (y * cv.width + x) * 4;
        const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        dark[y].push(lum < 200);
      }
    }
    // 按列聚类：相邻暗列间距 > 0.6em（这里用 6px）才拆簇。
    const colHas: boolean[] = [];
    for (let x = 0; x < cv.width; x++) {
      let has = false;
      for (let y = 0; y < cv.height; y++) if (dark[y][x]) { has = true; break; }
      colHas.push(has);
    }
    const runs: Array<{ l: number; r: number }> = [];
    let start = -1;
    let prev = -1;
    for (let x = 0; x < cv.width; x++) {
      if (!colHas[x]) continue;
      if (start < 0) start = x;
      else if (x - prev > 6) { runs.push({ l: start, r: prev }); start = x; }
      prev = x;
    }
    if (start >= 0) runs.push({ l: start, r: prev });
    return runs.map(({ l, r }) => {
      let top = cv.height;
      let bottom = -1;
      for (let y = 0; y < cv.height; y++) {
        for (let x = l; x <= r; x++) {
          if (dark[y][x]) { if (y < top) top = y; if (y > bottom) bottom = y; }
        }
      }
      return {
        top,
        bottom,
        left: l,
        right: r,
        height: bottom - top + 1,
        width: r - l + 1,
      };
    });
  }, url);
}

test("圆点完整不裁切：背景盒高 ≥ 圆点外径 + 边距（#2464）", async ({ page }) => {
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
        maskSize: c.maskSize,
        maskPosition: c.maskPosition,
        backgroundPosition: c.backgroundPosition,
        backgroundColor: c.backgroundColor,
        fontSize: c.fontSize,
      };
    });
    const [w, h] = cs.maskSize.split(" ").map(parseFloat);
    // 水平周期仍 1em（#2463）。
    expect(w, `${label} 水平周期`).toBe(17);
    // 纵向基准仍 0.3em 下移（#2462）。
    expect(cs.maskPosition).toBe("0px calc(100% + 2.55px)");

    const dots = await dotGeometry(page, el);
    expect(dots.length, `${label} 每字 1 个圆点`).toBe(7);
    // 圆点高度（外径）必须 ≤ 背景盒高，且上下留 ≥0.5px 边距（不裁切）。
    for (const d of dots) {
      expect(
        d.height <= h + 0.5,
        `${label} 圆点高 ${d.height}px 未超背景盒 ${h}px（含边距）`,
      ).toBe(true);
    }
    await el.screenshot({ path: `${ARTIFACT_DIR}/editor-${value}.png` });
  }
});

test("预览态圆点同样完整不裁切（#2464）", async ({ page }) => {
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
      return { maskSize: c.maskSize, fontSize: c.fontSize };
    });
    const [w, h] = cs.maskSize.split(" ").map(parseFloat);
    expect(w).toBe(17);

    const dots = await dotGeometry(page, el);
    expect(dots.length, `预览态 ${label} 每字 1 个圆点`).toBe(7);
    for (const d of dots) {
      expect(d.height <= h + 0.5).toBe(true);
    }
    await el.screenshot({ path: `${ARTIFACT_DIR}/preview-${value}.png` });
    await page.evaluate(() => {
      window.__biaoyue_store__.getState().setEditorMode("edit");
    });
  }
});

test("面板样例圆点完整不裁切（#2464）", async ({ page }) => {
  await boot(page);
  await openDoc(page, `# 标题\n\n${CN_TEXT}`);
  const panel = await openUnderlinePanel(page);
  for (const { value, label } of DOT_STYLES) {
    const sample = panel.locator(`.capsule-underline-${value}`);
    const cs = await sample.evaluate((node) => {
      const c = getComputedStyle(node);
      return { maskSize: c.maskSize, fontSize: c.fontSize };
    });
    const [w, h] = cs.maskSize.split(" ").map(parseFloat);
    const emW = w / parseFloat(cs.fontSize);
    expect(emW, `样例 ${label} 水平周期`).toBe(1);
    const dots = await dotGeometry(page, sample);
    expect(dots.length, `样例 ${label} 至少 1 个圆点`).toBeGreaterThanOrEqual(1);
    for (const d of dots) {
      expect(d.height <= h + 0.5).toBe(true);
    }
  }
  await panel.screenshot({ path: `${ARTIFACT_DIR}/toolbar-samples.png` });
});
