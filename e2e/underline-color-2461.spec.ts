import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const ARTIFACT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../.artifacts/2461",
);
mkdirSync(ARTIFACT_DIR, { recursive: true });

const RED = "#f0000e";
const RED_RGB = "rgb(240, 0, 14)";
const CUSTOM = ["hollow-dot", "filled-dot", "sketch-pencil", "sketch-marker"];
const BASE = [
  { value: "solid", label: "实线" },
  { value: "dashed", label: "虚线" },
  { value: "dotted", label: "点线" },
  { value: "wavy", label: "波浪" },
];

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
    window.__biaoyue_openFile__("/tmp/u2461.md", md, "u2461.md");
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

async function applyRed(page: Page, panel: Locator): Promise<void> {
  await panel.locator(`.capsule-swatch[data-swatch="${RED}"]`).first().click();
  await page.waitForTimeout(150);
}

test("自绘四线型跟随所选线色（编辑态，#2461）", async ({ page }) => {
  await boot(page);
  for (const style of CUSTOM) {
    await openDoc(page, "# 标题\n\n文字内容测试。");
    const panel = await openUnderlinePanel(page);
    await applyRed(page, panel);
    await panel.locator(`.capsule-underline-${style}`).click();
    await page.waitForTimeout(250);

    const el = page.locator(`.cm-underline-${style}`);
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const cs = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      const after = getComputedStyle(node, "::after");
      return {
        backgroundImage: c.backgroundImage,
        backgroundColor: c.backgroundColor,
        maskImage: c.maskImage,
        afterBackgroundColor: after.backgroundColor,
        afterMaskImage: after.maskImage,
        color: c.color,
        textDecorationColor: c.textDecorationColor,
      };
    });
    // 文字色不变，仍是正文色。
    expect(cs.color).toBe("rgb(36, 38, 43)");
    // 线色是所选红。
    expect(cs.textDecorationColor).toBe(RED_RGB);
    // 文字安全：文字元素本身无 mask、无实底。
    expect(cs.maskImage).toBe("none");
    expect(cs.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    // 自绘取色：圆点型在 background-image（gradient 解析 var(--u-color)），
    // 手绘型在 ::after 的 background-color。
    const painted = `${cs.backgroundImage} ${cs.afterBackgroundColor}`;
    expect(painted).toContain(RED_RGB);

    await el.screenshot({ path: `${ARTIFACT_DIR}/editor-${style}.png` });
  }
});

test("自绘四线型跟随所选线色（预览态，#2461）", async ({ page }) => {
  await boot(page);
  for (const style of CUSTOM) {
    const md = `<u style="text-decoration-style:${style};text-decoration-color:${RED};--u-color:${RED}">文字内容测试。</u>`;
    await openDoc(page, `# 标题\n\n${md}`);
    await page.evaluate(() => {
      window.__biaoyue_store__.getState().setEditorMode("preview");
    });
    await page.waitForTimeout(300);

    const el = page.locator(`.preview-content u[style*="${style}"]`);
    await expect(el).toHaveCount(1, { timeout: 3000 });
    // 内联样式确实带 --u-color（sanitizer 未剥掉）。
    await expect(el).toHaveAttribute("style", /--u-color:#f0000e/);
    const cs = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      const after = getComputedStyle(node, "::after");
      return {
        backgroundImage: c.backgroundImage,
        backgroundColor: c.backgroundColor,
        maskImage: c.maskImage,
        afterBackgroundColor: after.backgroundColor,
        color: c.color,
        textDecorationColor: c.textDecorationColor,
      };
    });
    expect(cs.color).toBe("rgb(36, 38, 43)");
    expect(cs.textDecorationColor).toBe(RED_RGB);
    expect(cs.maskImage).toBe("none");
    expect(cs.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    const painted = `${cs.backgroundImage} ${cs.afterBackgroundColor}`;
    expect(painted).toContain(RED_RGB);

    await el.screenshot({ path: `${ARTIFACT_DIR}/preview-${style}.png` });
    await page.evaluate(() => {
      window.__biaoyue_store__.getState().setEditorMode("edit");
    });
  }
});

test("面板样例跟随所选线色（#2461）", async ({ page }) => {
  await boot(page);
  await openDoc(page, "# 标题\n\n文字内容测试。");
  const panel = await openUnderlinePanel(page);
  await applyRed(page, panel);
  for (const style of CUSTOM) {
    const sample = panel.locator(`.capsule-underline-${style}`);
    const cs = await sample.evaluate((node) => {
      const c = getComputedStyle(node);
      const after = getComputedStyle(node, "::after");
      return {
        backgroundImage: c.backgroundImage,
        backgroundColor: c.backgroundColor,
        maskImage: c.maskImage,
        afterBackgroundColor: after.backgroundColor,
        textDecorationColor: c.textDecorationColor,
      };
    });
    expect(cs.textDecorationColor).toBe(RED_RGB);
    expect(cs.maskImage).toBe("none");
    expect(cs.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    expect(
      `${cs.backgroundImage} ${cs.afterBackgroundColor}`,
    ).toContain(RED_RGB);
  }
  await panel.screenshot({ path: `${ARTIFACT_DIR}/toolbar-samples.png` });
});

test("基础四线型仍走原生 text-decoration-color，不回归", async ({ page }) => {
  await boot(page);
  for (const { value, label } of BASE) {
    await openDoc(page, "# 标题\n\n文字内容测试。");
    const panel = await openUnderlinePanel(page);
    await applyRed(page, panel);
    await panel
      .locator(`.capsule-panel-sample[aria-label="下划线${label}"]`)
      .click();
    await page.waitForTimeout(250);

    const el = page.locator(".cm-underline");
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const cs = await el.evaluate((node) => {
      const c = getComputedStyle(node);
      return {
        textDecorationStyle: c.textDecorationStyle,
        textDecorationColor: c.textDecorationColor,
        textDecorationLine: c.textDecorationLine,
        backgroundImage: c.backgroundImage,
      };
    });
    expect(cs.textDecorationLine).toBe("underline");
    expect(cs.textDecorationStyle).toBe(value);
    expect(cs.textDecorationColor).toBe(RED_RGB);
    expect(cs.backgroundImage).toBe("none");

    await el.screenshot({ path: `${ARTIFACT_DIR}/base-${value}.png` });
  }
});
