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
 * 圆点带墨迹探针：在元素盒内取「圆点所在行带」（盒底上方 0.5em），
 * 统计该带内暗像素的列分布，按 1em 周期（34px @2x）聚类出圆点，
 * 返回每个圆点的水平宽度（≈ 直径）与可见圆点数。
 */
async function dotBand(
  page: Page,
  el: Locator,
): Promise<{ widths: number[]; inkRows: number }> {
  const box = await el.boundingBox();
  if (!box) throw new Error("no bounding box");
  const shot = await page.screenshot({
    clip: { x: box.x, y: box.y, width: box.width, height: box.height },
  });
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
    const W = cv.width;
    const H = cv.height;
    const bandTop = Math.max(0, H - 9);
    const colHas: boolean[] = [];
    for (let x = 0; x < W; x++) {
      let has = false;
      for (let y = bandTop; y < H; y++) {
        const i = (y * W + x) * 4;
        const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        if (lum < 200) { has = true; break; }
      }
      colHas.push(has);
    }
    // 1em 周期（@1x = 17px；截图为 1x）。
    const period = 17;
    const widths: number[] = [];
    for (let start = 0; start + period <= W; start += period) {
      let n = 0;
      for (let x = start; x < start + period; x++) if (colHas[x]) n++;
      widths.push(n);
    }
    let inkRows = 0;
    for (let y = bandTop; y < H; y++) {
      let dark = 0;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const lum = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
        if (lum < 200) dark++;
      }
      if (dark > 0) inkRows++;
    }
    return { widths, inkRows };
  }, url);
}

/** 文字安全：文字元素不得带 mask / 实底 background-color，且用 gradient 画线。 */
async function assertTextSafe(el: Locator, label: string) {
  const cs = await el.evaluate((node) => {
    const c = getComputedStyle(node);
    return {
      maskImage: c.maskImage,
      backgroundColor: c.backgroundColor,
      backgroundImage: c.backgroundImage,
      color: c.color,
      text: node.textContent,
    };
  });
  expect(cs.text, `${label} 文字内容`).toBe(CN_TEXT);
  expect(cs.maskImage, `${label} 文字元素无 mask`).toBe("none");
  expect(cs.backgroundColor, `${label} 文字元素无实底`).toBe(
    "rgba(0, 0, 0, 0)",
  );
  expect(cs.backgroundImage, `${label} 用 gradient 画线`).toContain(
    "radial-gradient",
  );
}

test("圆点完整不裁切、文字不被遮（#2464 回归）", async ({ page }) => {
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
    await assertTextSafe(el, label);

    const cs = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      return {
        backgroundSize: c.backgroundSize,
        backgroundPosition: c.backgroundPosition,
        fontSize: c.fontSize,
      };
    });
    const [w, h] = cs.backgroundSize.split(" ").map(parseFloat);
    // 水平周期仍 1em（#2463）。
    expect(w, `${label} 水平周期`).toBe(17);
    // 纵向基准仍 0.3em 下移（#2462）。
    expect(cs.backgroundPosition).toBe("0px calc(100% + 1.36px)");
    // 背景盒高 0.6em ≥ 圆点外径 0.4em，圆点完整不裁切。
    expect(h, `${label} 背景盒高`).toBeCloseTo(10.2, 1);
    expect(h, `${label} 盒高 ≥ 圆点外径`).toBeGreaterThanOrEqual(6.8);

    const band = await dotBand(page, el);
    // 7 个圆点对应 7 个汉字（句号无下划线圆点）。
    expect(band.widths.length, `${label} 每字 1 个圆点`).toBe(7);
    expect(band.inkRows, `${label} 圆点完整可见`).toBeGreaterThanOrEqual(4);
    await el.screenshot({ path: `${ARTIFACT_DIR}/editor-${value}.png` });
  }
});

test("空心与实心圆点外直径相等（#2464）", async ({ page }) => {
  await boot(page);
  const widths: Record<string, number> = {};
  for (const { value, label, sel } of DOT_STYLES) {
    await openDoc(page, `# 标题\n\n${CN_TEXT}`);
    const panel = await openUnderlinePanel(page);
    await panel
      .locator(`.capsule-panel-sample[aria-label="下划线${label}"]`)
      .click();
    await page.waitForTimeout(250);
    const el = page.locator(sel);
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const band = await dotBand(page, el);
    expect(band.widths.length).toBe(7);
    widths[value] = band.widths[0];
  }
  expect(
    Math.abs(widths["hollow-dot"] - widths["filled-dot"]),
    "空心/实心外直径差 ≤1px（@2x）",
  ).toBeLessThanOrEqual(2);
});

test("预览态圆点同样完整、文字不被遮（#2464）", async ({ page }) => {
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
    await assertTextSafe(el, `预览态 ${label}`);

    const cs = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      return { backgroundSize: c.backgroundSize, fontSize: c.fontSize };
    });
    const [w, h] = cs.backgroundSize.split(" ").map(parseFloat);
    expect(w).toBe(17);
    expect(h).toBeCloseTo(10.2, 1);

    const band = await dotBand(page, el);
    expect(band.widths.length, `预览态 ${label} 每字 1 个圆点`).toBe(7);
    expect(band.inkRows).toBeGreaterThanOrEqual(4);
    await el.screenshot({ path: `${ARTIFACT_DIR}/preview-${value}.png` });
    await page.evaluate(() => {
      window.__biaoyue_store__.getState().setEditorMode("edit");
    });
  }
});

test("面板样例圆点完整、文字可见、选中态保留线（#2464）", async ({ page }) => {
  await boot(page);
  await openDoc(page, `# 标题\n\n${CN_TEXT}`);
  const panel = await openUnderlinePanel(page);
  for (const { value, label } of DOT_STYLES) {
    const sample = panel.locator(`.capsule-underline-${value}`);
    const cs = await sample.evaluate((node) => {
      const c = getComputedStyle(node);
      return {
        backgroundSize: c.backgroundSize,
        fontSize: c.fontSize,
        text: node.textContent,
        maskImage: c.maskImage,
        backgroundColor: c.backgroundColor,
      };
    });
    expect(cs.text, `样例 ${label} 显示「文字」`).toBe("文字");
    expect(cs.maskImage, `样例 ${label} 无 mask`).toBe("none");
    expect(cs.backgroundColor, `样例 ${label} 无实底`).toBe(
      "rgba(0, 0, 0, 0)",
    );
    const [w, h] = cs.backgroundSize.split(" ").map(parseFloat);
    const emW = w / parseFloat(cs.fontSize);
    expect(emW, `样例 ${label} 水平周期`).toBe(1);
    expect(h, `样例 ${label} 盒高 ≥ 圆点外径`).toBeGreaterThanOrEqual(6.8);
    const band = await dotBand(page, sample);
    expect(band.widths.length, `样例 ${label} 至少 1 个圆点`).toBeGreaterThanOrEqual(1);
    expect(band.inkRows, `样例 ${label} 圆点可见`).toBeGreaterThanOrEqual(3);
  }

  // 选中态：样例保留自己的 background-image（线不被清掉）。
  await panel.locator('.capsule-panel-sample[aria-label="下划线空圆心"]').click();
  await page.waitForTimeout(250);
  const active = panel.locator(".capsule-panel-sample.is-active");
  await expect(active).toHaveCount(1);
  const act = await active.evaluate((node) => {
    const c = getComputedStyle(node);
    return {
      cls: node.className,
      backgroundImage: c.backgroundImage,
      backgroundColor: c.backgroundColor,
      text: node.textContent,
    };
  });
  expect(act.text).toBe("文字");
  expect(act.backgroundImage, "选中态保留圆点线").toContain("radial-gradient");
  expect(act.backgroundColor, "选中态有柔和底").not.toBe("rgba(0, 0, 0, 0)");
  await panel.screenshot({ path: `${ARTIFACT_DIR}/toolbar-samples.png` });
});
