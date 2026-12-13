import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

/** QG-5 证据截图目录（#2452）：本地 .artifacts，不入库。 */
const ARTIFACT_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../.artifacts/2452",
);
mkdirSync(ARTIFACT_DIR, { recursive: true });

/** 线型面板两排（#2452）：第一排 4 基础，第二排 4 新增。 */
const ROW_1 = ["实线", "虚线", "点线", "波浪"];
const ROW_2 = ["空圆心", "实圆心", "手绘铅笔", "手绘马克笔"];

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/underline8.md",
      "# 标题\n\n正文。",
      "underline8.md",
    );
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.__biaoyue_store__.getState().setEditorMode("edit");
    window.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
}

/** 三击选中正文行，展开下划线二级面板。 */
async function openUnderlinePanel(page: Page) {
  await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
  await capsule.locator('.capsule-btn[data-action="format-underline"]').hover();
  const panel = page.locator('[data-testid="capsule-underline-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });
  return panel;
}

/** 线型两排容器（面板内紧跟「线型」标签的两个 .capsule-panel-row）。 */
function styleRows(panel: Locator) {
  return panel.locator(".capsule-panel-row:has(.capsule-panel-sample)");
}

async function rowLabels(panel: Locator, index: number) {
  const labels = await styleRows(panel).nth(index).locator(".capsule-panel-sample").evaluateAll(
    (els) => els.map((el) => el.getAttribute("aria-label") ?? ""),
  );
  return labels;
}

test("线型面板两排 4+4；顺序、写回与恢复默认", async ({ page }) => {
  await boot(page);
  const panel = await openUnderlinePanel(page);

  // 两排，每排 4 项；面板内样例总数仍为 8。
  await expect(styleRows(panel)).toHaveCount(2);
  await expect(panel.locator(".capsule-panel-sample")).toHaveCount(8);
  expect(await rowLabels(panel, 0)).toEqual(ROW_1.map((l) => `下划线${l}`));
  expect(await rowLabels(panel, 1)).toEqual(ROW_2.map((l) => `下划线${l}`));

  await expect(panel.locator(".capsule-underline-hollow-dot")).toHaveCount(1);
  await expect(panel.locator(".capsule-underline-sketch-marker")).toHaveCount(1);

  await page.screenshot({ path: `${ARTIFACT_DIR}/state-1-panel-two-rows.png` });
  await styleRows(panel).nth(0).screenshot({
    path: `${ARTIFACT_DIR}/state-2-row1-order.png`,
  });
  await styleRows(panel).nth(1).screenshot({
    path: `${ARTIFACT_DIR}/state-3-row2-order.png`,
  });

  // 第二排首项写回：空圆心自绘（radial-gradient + 偏移）。
  await panel.locator(".capsule-underline-hollow-dot").click();
  await expect(page.locator(".cm-underline-hollow-dot")).toHaveCount(1, {
    timeout: 3000,
  });
  const content = await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const state = store.getState();
    return state.tabs[state.activeTabId]?.content ?? "";
  });
  expect(content).toContain("text-decoration-style:hollow-dot");
  const m = await page.evaluate(() => {
    const el = document.querySelector(
      ".cm-underline-hollow-dot",
    ) as HTMLElement;
    const cs = getComputedStyle(el);
    return {
      mask: cs.maskImage,
      bg: cs.backgroundImage,
      bgColor: cs.backgroundColor,
      offset: parseFloat(cs.textUnderlineOffset),
    };
  });
  // #2464 回归：圆点型回到 radial-gradient，文字元素无 mask、无实底。
  expect(m.mask).toBe("none");
  expect(m.bg).toContain("radial-gradient");
  expect(m.bgColor).toBe("rgba(0, 0, 0, 0)");
  expect(m.offset).toBeGreaterThan(3);

  // 第二排末项写回：手绘马克笔。
  await panel.locator(".capsule-underline-sketch-marker").click();
  await expect(page.locator(".cm-underline-sketch-marker")).toHaveCount(1, {
    timeout: 3000,
  });
  await page.screenshot({ path: `${ARTIFACT_DIR}/state-4-sketch-marker-applied.png` });

  // 恢复默认：去掉下划线标记。
  await panel.locator('[data-testid="capsule-underline-restore"]').click();
  await expect(page.locator(".cm-underline-sketch-marker")).toHaveCount(0, {
    timeout: 3000,
  });
});

test("收起再展开：两排顺序与项数保持一致，无重排残留", async ({ page }) => {
  await boot(page);
  const panel = await openUnderlinePanel(page);
  expect(await rowLabels(panel, 0)).toEqual(ROW_1.map((l) => `下划线${l}`));
  expect(await rowLabels(panel, 1)).toEqual(ROW_2.map((l) => `下划线${l}`));

  // 收起：点面板与工具条并集外的空白处（编辑器顶部空白），触发外部 pointerdown 关闭。
  await page.locator(".cm-scroller").click({
    position: { x: 8, y: 4 },
    force: true,
  });
  await expect(
    page.locator('[data-testid="capsule-underline-panel"]'),
  ).toHaveCount(0, { timeout: 3000 });

  // 再展开：重新选中并 hover。
  const panel2 = await openUnderlinePanel(page);
  await expect(styleRows(panel2)).toHaveCount(2);
  expect(await rowLabels(panel2, 0)).toEqual(ROW_1.map((l) => `下划线${l}`));
  expect(await rowLabels(panel2, 1)).toEqual(ROW_2.map((l) => `下划线${l}`));
});

/** 8 型（#2462）：原生 4 + 自绘 4。 */
const ALL_STYLES = [
  { value: "solid", label: "实线", sel: ".cm-underline" },
  { value: "dashed", label: "虚线", sel: ".cm-underline" },
  { value: "dotted", label: "点线", sel: ".cm-underline" },
  { value: "wavy", label: "波浪", sel: ".cm-underline" },
  { value: "hollow-dot", label: "空圆心", sel: ".cm-underline-hollow-dot" },
  { value: "filled-dot", label: "实圆心", sel: ".cm-underline-filled-dot" },
  { value: "sketch-pencil", label: "手绘铅笔", sel: ".cm-underline-sketch-pencil" },
  { value: "sketch-marker", label: "手绘马克笔", sel: ".cm-underline-sketch-marker" },
];

/** 截区域逐行暗像素（亮度 < 128 的像素数），返回有墨迹的行号（相对 clipY）。 */
async function inkRows(
  page: Page,
  clip: { x: number; y: number; width: number; height: number },
): Promise<number[]> {
  const shot = await page.screenshot({ clip });
  const dataUrl = "data:image/png;base64," + shot.toString("base64");
  const rows = await page.evaluate(async (url) => {
    const img = new Image();
    await new Promise((ok, err) => {
      img.onload = ok;
      img.onerror = err;
      img.src = url;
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
  }, dataUrl);
  return rows.map((c, i) => (c > 0 ? i : -1)).filter((i) => i >= 0);
}

/** 文字墨迹底边（无下划线时），作为所有线型的共同基准。 */
async function textInkBottom(page: Page, lineBox: { x: number; y: number; width: number; height: number }): Promise<number> {
  const rows = await inkRows(page, { x: lineBox.x, y: lineBox.y, width: 200, height: lineBox.height });
  return rows[rows.length - 1] + lineBox.y;
}

/** 线底：元素盒下方 30px 内最后一行墨迹。 */
async function lineBottom(
  page: Page,
  box: { x: number; y: number; width: number; height: number },
): Promise<number> {
  const clipY = box.y - 20;
  const rows = await inkRows(page, { x: box.x, y: clipY, width: box.width, height: box.height + 30 });
  return rows[rows.length - 1] + clipY;
}

test("8 线型纵向基准统一 0.3em（#2462）", async ({ page }) => {
  await boot(page);
  const line = page.locator(".cm-line").nth(2);
  const lineBox = await line.boundingBox();
  const baseline = await textInkBottom(page, lineBox!);

  const gaps: Array<{ value: string; gap: number }> = [];
  for (const { value, label, sel } of ALL_STYLES) {
    // 面板水平居中于按钮（#2364）后覆盖范围更宽，先 Esc 关面板再点下一行。
    await page.keyboard.press("Escape");
    await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
    const capsule = page.locator('[data-testid="selection-capsule"]');
    await expect(capsule).toBeVisible({ timeout: 3000 });
    await capsule.locator('.capsule-btn[data-action="format-underline"]').hover();
    const panel = page.locator('[data-testid="capsule-underline-panel"]');
    await expect(panel).toBeVisible({ timeout: 3000 });
    await panel
      .locator(`.capsule-panel-sample[aria-label="下划线${label}"]`)
      .click();
    await page.waitForTimeout(250);

    const el = page.locator(sel).first();
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const box = await el.boundingBox();
    const bottom = await lineBottom(page, box!);
    gaps.push({ value, gap: bottom - baseline });
    await el.screenshot({ path: `${ARTIFACT_DIR}/offset-${value}.png` });
  }

  // 原生 solid 线底在文字墨迹底边下 4px（0.3em @17px + 墨迹下沉）。
  // 波浪线形状下垂，线底更低，单独放宽。
  const native = gaps[0].gap;
  for (const { value, gap } of gaps) {
    const tolerance = value === "wavy" ? 6 : 1;
    expect(Math.abs(gap - native), `${value} 与原生 solid 差距`).toBeLessThanOrEqual(tolerance);
  }
});

test("切换线型不改变行盒高度（#2462）", async ({ page }) => {
  await boot(page);
  const line = page.locator(".cm-line").nth(2);
  const before = await line.evaluate((el) => el.getBoundingClientRect().height);

  for (const { label } of ALL_STYLES) {
    await page.keyboard.press("Escape");
    await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
    const capsule = page.locator('[data-testid="selection-capsule"]');
    await expect(capsule).toBeVisible({ timeout: 3000 });
    await capsule.locator('.capsule-btn[data-action="format-underline"]').hover();
    const panel = page.locator('[data-testid="capsule-underline-panel"]');
    await expect(panel).toBeVisible({ timeout: 3000 });
    await panel
      .locator(`.capsule-panel-sample[aria-label="下划线${label}"]`)
      .click();
    await page.waitForTimeout(200);
    const h = await line.evaluate((el) => el.getBoundingClientRect().height);
    expect(h, `${label} 行盒高度`).toBe(before);
  }
});
