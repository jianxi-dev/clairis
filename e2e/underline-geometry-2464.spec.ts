import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const ARTIFACT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../.artifacts/underline-r2",
);
mkdirSync(ARTIFACT_DIR, { recursive: true });

const RED = "#f0000e";
const RED_RGB = "rgb(240, 0, 14)";
const BLUE = "#4c88ff";
const BLUE_RGB = "rgb(76, 136, 255)";
const CUSTOM = ["hollow-dot", "filled-dot", "sketch-pencil", "sketch-marker"];
const NATIVE = ["solid", "dashed", "dotted", "wavy"];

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

async function applyColor(page: Page, panel: Locator, swatch: string) {
  await panel.locator(`.capsule-swatch[data-swatch="${swatch}"]`).first().click();
  await page.waitForTimeout(150);
}

test("圆点外径缩小且空心/实心等径（#2464）", async ({ page }) => {
  await boot(page);
  for (const style of ["hollow-dot", "filled-dot"] as const) {
    await openDoc(page, "# 标题\n\n文字内容测试。");
    const panel = await openUnderlinePanel(page);
    await applyColor(page, panel, RED);
    await panel.locator(`.capsule-underline-${style}`).click();
    await page.waitForTimeout(250);

    const el = page.locator(`.cm-underline-${style}`);
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const metrics = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      const em = parseFloat(c.fontSize);
      const size = c.backgroundSize.split(" ");
      return {
        backgroundSize: c.backgroundSize,
        boxW: parseFloat(size[0]),
        boxH: parseFloat(size[1]),
        em,
        diameterEm: parseFloat(size[1]) / em,
      };
    });
    // 背景盒高 = 圆外径 = 0.4em（比上一轮 0.6em 小），空心/实心共用同一盒高。
    expect(metrics.boxH).toBeCloseTo(metrics.em * 0.4, 1);
    await el.screenshot({ path: `${ARTIFACT_DIR}/dot-${style}.png` });
  }
});

test("八种线型线顶对齐同一偏移（#2464）", async ({ page }) => {
  await boot(page);
  await openDoc(page, "# 标题\n\n文字内容测试。");
  const panel = await openUnderlinePanel(page);
  const tops: Array<{ style: string; topEm: number }> = [];
  for (const style of [...NATIVE, ...CUSTOM]) {
    await panel
      .locator(`.capsule-panel-sample[aria-label="下划线${label(style)}"]`)
      .click();
    await page.waitForTimeout(200);
    const el =
      CUSTOM.includes(style)
        ? page.locator(`.cm-underline-${style}`)
        : page.locator(".cm-underline").first();
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const topEm = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      const em = parseFloat(c.fontSize);
      const line = node.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      return (line.top - text.bottom) / em;
    });
    tops.push({ style, topEm });
  }
  // 原生 solid 的 text-underline-offset=0.3em 是线顶基准；自绘型线顶应落在
  // 同一位置（1px 内）。
  const solid = tops.find((t) => t.style === "solid")!;
  for (const t of tops) {
    expect(Math.abs(t.topEm - solid.topEm)).toBeLessThan(0.05);
  }
  await page.screenshot({ path: `${ARTIFACT_DIR}/alignment.png` });
});

test("预览态自绘线跟随所选线色（#2464）", async ({ page }) => {
  await boot(page);
  for (const [style, hex, rgb] of [
    ["hollow-dot", RED, RED_RGB],
    ["sketch-marker", BLUE, BLUE_RGB],
  ] as const) {
    const md = `<u style="text-decoration-style:${style};text-decoration-color:${hex}">文字内容测试。</u>`;
    await openDoc(page, `# 标题\n\n${md}`);
    await page.evaluate(() => {
      window.__biaoyue_store__.getState().setEditorMode("preview");
    });
    await page.waitForTimeout(300);

    const el = page.locator(`.preview-content u.u-underline-${style}`);
    await expect(el).toHaveCount(1, { timeout: 3000 });
    // 旧文档只写 text-decoration-color：渲染器应补出 --u-color。
    await expect(el).toHaveAttribute("style", /--u-color:/);
    const painted = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      const after = getComputedStyle(node, "::after");
      return `${c.backgroundImage} ${after.backgroundColor}`;
    });
    expect(painted).toContain(rgb);
    await el.screenshot({ path: `${ARTIFACT_DIR}/preview-${style}.png` });
    await page.evaluate(() => {
      window.__biaoyue_store__.getState().setEditorMode("edit");
    });
  }
});

test("面板样例无文字、八线等长（#2464）", async ({ page }) => {
  await boot(page);
  await openDoc(page, "# 标题\n\n文字内容测试。");
  const panel = await openUnderlinePanel(page);
  const samples = panel.locator(".capsule-panel-sample");
  await expect(samples).toHaveCount(8);
  const widths: number[] = [];
  for (let i = 0; i < 8; i += 1) {
    const sample = samples.nth(i);
    expect(await sample.textContent()).toBe("");
    const line = sample.locator(".capsule-panel-sample-line");
    await expect(line).toHaveCount(1);
    widths.push((await line.boundingBox())!.width);
  }
  const min = Math.min(...widths);
  const max = Math.max(...widths);
  expect(max - min).toBeLessThan(1);
  await panel.screenshot({ path: `${ARTIFACT_DIR}/panel.png` });
});

function label(value: string): string {
  const map: Record<string, string> = {
    solid: "实线",
    dashed: "虚线",
    dotted: "点线",
    wavy: "波浪",
    "hollow-dot": "空圆心",
    "filled-dot": "实圆心",
    "sketch-pencil": "手绘铅笔",
    "sketch-marker": "手绘马克笔",
  };
  return map[value] ?? value;
}
