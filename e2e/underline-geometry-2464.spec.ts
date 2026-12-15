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

let docSeq = 0;

async function openDoc(page: Page, markdown: string): Promise<void> {
  // 唯一路径：同路径重开不触发工具条销毁，旧面板会残留挡住点击（#2364 后面板
  // 水平居中于按钮，覆盖范围比垂直居中时更宽）。
  const path = `/tmp/u2464-${docSeq++}.md`;
  await page.evaluate(
    ([md, p]) => {
      window.__biaoyue_openFile__(p, md, p.split("/").pop()!);
      window.__biaoyue_store__.getState().setEditorMode("edit");
    },
    [markdown, path],
  );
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

async function applyColor(page: Page, panel: Locator, swatch: string) {
  await panel
    .locator(`.capsule-swatch[data-swatch="${swatch}"]`)
    .first()
    .click();
  await page.waitForTimeout(150);
}

/** 独立未选中 span 的原生下划线可见线顶相对文字底的 gap（px）。 */
async function measureNativeUnderlineGap(page: Page): Promise<number | null> {
  await page.evaluate((color) => {
    document.getElementById("probe-native-host")?.remove();
    const host = document.createElement("div");
    host.id = "probe-native-host";
    host.style.cssText = "position:fixed;left:0;top:0;z-index:999999;background:#fff;";
    const s = document.createElement("span");
    s.id = "probe-native";
    s.textContent = "文字内容测试。";
    const cs = getComputedStyle(document.querySelector(".cm-line")!);
    s.style.cssText = `font:${cs.font};text-decoration:underline;text-decoration-color:${color};text-underline-offset:0.3em;`;
    host.appendChild(s);
    document.body.appendChild(host);
  }, RED);
  await page.waitForTimeout(150);
  const el = page.locator("#probe-native");
  const top = await visibleLineTop(page, el);
  const textBottom = await el.evaluate((node) => {
    const range = document.createRange();
    range.selectNodeContents(node);
    return range.getBoundingClientRect().bottom;
  });
  await page.evaluate(() => document.getElementById("probe-native-host")?.remove());
  return top === null ? null : top - textBottom;
}

/**
 * 截取元素包围盒下方区域，像素扫描第一条红色（所选线色）行，返回其绝对 y。
 * 原生 solid 与自绘型都靠这个可见线顶对比，避免「元素盒顶 = 文字顶」的误判。
 */
async function visibleLineTop(page: Page, el: Locator): Promise<number | null> {
  const box = await el.boundingBox();
  if (!box) return null;
  const shot = await page.screenshot({
    clip: {
      x: box.x - 2,
      y: box.y - 2,
      width: box.width + 4,
      height: box.height + 12,
    },
  });
  return page
    .evaluate(
      async ({ b64 }) => {
        const img = new Image();
        const bmp = await new Promise<ImageBitmap>((res) => {
          img.onload = () => res(img);
          img.src = "data:image/png;base64," + b64;
        });
        const cv = document.createElement("canvas");
        cv.width = bmp.width;
        cv.height = bmp.height;
        const ctx = cv.getContext("2d")!;
        ctx.drawImage(bmp, 0, 0);
        const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
        for (let y = 0; y < cv.height; y++) {
          for (let x = 0; x < cv.width; x++) {
            const i = (y * cv.width + x) * 4;
            if (data[i] > 150 && data[i + 1] < 100 && data[i + 2] < 100) {
              return y;
            }
          }
        }
        return null;
      },
      { b64: shot.toString("base64") },
    )
    .then((row) => (row === null ? null : box.y - 2 + row));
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
    // 背景盒高 0.4em（空心/实心共用同一盒高）；圆外径 0.26em < 盒高。
    expect(metrics.boxH).toBeCloseTo(metrics.em * 0.4, 1);
    await el.screenshot({ path: `${ARTIFACT_DIR}/dot-${style}.png` });
  }
});

test("圆点底部不被裁切、顶边仍在原生线顶（#2464 第四轮）", async ({ page }) => {
  await boot(page);
  for (const style of ["hollow-dot", "filled-dot"] as const) {
    await openDoc(page, "# 标题\n\n文字内容测试。");
    const panel = await openUnderlinePanel(page);
    await applyColor(page, panel, RED);
    await panel.locator(`.capsule-underline-${style}`).click();
    await page.waitForTimeout(250);

    const el = page.locator(`.cm-underline-${style}`);
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const box = await el.boundingBox();
    expect(box).not.toBeNull();

    // 元素盒底 = 圆点可见底 + 余量；圆点必须完整落进盒内（background-clip:
    // border-box 会裁掉越出盒底的部分）。
    const geo = await el.evaluate((node) => {
      const r = node.getBoundingClientRect();
      const c = getComputedStyle(node);
      return {
        elBottom: r.bottom,
        elHeight: r.height,
        paddingBottom: c.paddingBottom,
        backgroundPosition: c.backgroundPosition,
      };
    });

    // 像素扫描：元素盒下方区域，红色墨迹的最底行必须距盒底 ≥0（不越盒），
    // 且最底行与最顶行之间跨度 ≈ 0.26em（完整圆，含抗锯齿）。
    const shot = await page.screenshot({
      clip: {
        x: box!.x - 2,
        y: box!.y - 2,
        width: box!.width + 4,
        height: box!.height + 12,
      },
    });
    const ink = await page.evaluate(async (b64) => {
      const img = new Image();
      await new Promise<void>((ok, err) => {
        img.onload = () => ok();
        img.onerror = err;
        img.src = "data:image/png;base64," + b64;
      });
      const cv = document.createElement("canvas");
      cv.width = img.width;
      cv.height = img.height;
      const ctx = cv.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let first = -1;
      let last = -1;
      for (let y = 0; y < cv.height; y++) {
        for (let x = 0; x < cv.width; x++) {
          const i = (y * cv.width + x) * 4;
          if (d[i] > 150 && d[i + 1] < 120 && d[i + 2] < 130) {
            if (first < 0) first = y;
            last = y;
            break;
          }
        }
      }
      return { first, last };
    }, shot.toString("base64"));

    const inkTopAbs = box!.y - 2 + ink.first;
    const inkBottomAbs = box!.y - 2 + ink.last;
    const em = 17;
    const diameterPx = inkBottomAbs - inkTopAbs + 1;
    // 完整圆：可见跨度 ≈ 0.26em（4.42px），抗锯齿下 4–6px 都算完整；
    // 上一轮被裁时只有 4px 且底行正好压在盒底。
    expect(diameterPx).toBeGreaterThanOrEqual(em * 0.26 - 1);
    expect(diameterPx).toBeLessThanOrEqual(em * 0.26 + 2);
    // 底部不越盒：最底墨迹行在元素盒底之上（含盒底行）。
    expect(inkBottomAbs).toBeLessThanOrEqual(geo.elBottom + 0.5);
    // 顶边仍在原生线顶附近（文字底下方 ≈1px，#2530 对齐不变）。
    const textBottom = await el.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().bottom;
    });
    expect(inkTopAbs - textBottom).toBeGreaterThan(0);
    expect(inkTopAbs - textBottom).toBeLessThanOrEqual(2);
    await el.screenshot({ path: `${ARTIFACT_DIR}/dot-bottom-${style}.png` });
  }
});

test("自绘线顶对齐原生线顶且落在文字下方（#2464 第三轮）", async ({ page }) => {
  await boot(page);
  await openDoc(page, "# 标题\n\n文字内容测试。");
  const panel = await openUnderlinePanel(page);
  await applyColor(page, panel, RED);

  // 原生线顶基准：独立未选中 span（选中态下 text-decoration 用文字色渲染，
  // 像素扫描取不到线色），字体与 .cm-line 一致。取相对文字底的 gap。
  const nativeGap = await measureNativeUnderlineGap(page);
  expect(nativeGap).not.toBeNull();

  const gaps: Array<{ style: string; gap: number | null }> = [];
  for (const style of CUSTOM) {
    await panel
      .locator(`.capsule-panel-sample[aria-label="下划线${label(style)}"]`)
      .click();
    await page.waitForTimeout(250);
    const el = page.locator(`.cm-underline-${style}`);
    await expect(el).toHaveCount(1, { timeout: 3000 });
    const top = await visibleLineTop(page, el);
    const textBottom = await el.evaluate((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getBoundingClientRect().bottom;
    });
    gaps.push({ style, gap: top === null ? null : top - textBottom });
  }

  // 自绘线可见线顶与原生线顶相差 ≤1px，且都落在文字下方（gap > 0）。
  for (const g of gaps) {
    expect(g.gap).not.toBeNull();
    expect(Math.abs(g.gap! - nativeGap!)).toBeLessThanOrEqual(1);
    expect(g.gap!).toBeGreaterThan(0);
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

test("面板打开时默认实线显示选中态（#2727）", async ({ page }) => {
  await boot(page);
  await openDoc(
    page,
    "# 标题\n\n<u>裸下划线文字</u> 与 <u style=\"text-decoration-color:#f2962c\"><br> 含标签</u>",
  );
  const panel = await openUnderlinePanel(page);
  const solid = panel.locator(".capsule-panel-sample").first();
  await expect(solid).toHaveClass(/is-active/, { timeout: 3000 });
  await expect(solid).toHaveAttribute("aria-checked", "true");
  await panel.screenshot({ path: `${ARTIFACT_DIR}/selected-solid.png` });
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
