import { mkdirSync } from "node:fs";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { revealStatusBar } from "./helpers/ui-probe";

async function shot(page: Page, name: string) {
  mkdirSync(".artifacts/835", { recursive: true });
  await page.screenshot({ path: `.artifacts/835/${name}.png` });
}

/**
 * editor-surface-batch19 / A2（#835）：一切自绘悬停提示只渲染一种胶囊外壳。
 *
 * 锚点：A-2.1 任一类自绘提示的计算 border-radius ≥ 提示高度一半；
 *       A-2.2 矩形外壳提示节点数 = 0。
 *
 * 覆盖的自绘提示类型：按钮提示、轮盘根扇区 / 二级单元 / 色条提示、
 * 页签名提示、表格边界 pin 悬停插入线。所有提示的计算圆角必须相等（同一外壳常量）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const WHEEL = '[data-testid="selection-roulette"]';
const DOC = ["# 标题", "", "第一段正文", "", "第二段正文", ""].join("\n");
const MOD = process.platform === "darwin" ? "Meta" : "Control";
const HOTKEY = `${MOD}+Shift+Space`;

interface Shell {
  radius: number;
  height: number;
  rawRadius: string;
}

async function shellOf(locator: Locator): Promise<Shell> {
  return locator.evaluate((el) => {
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const raw = cs.borderRadius;
    const first = raw.trim().split(/\s+/)[0] ?? raw;
    return { radius: parseFloat(first), height: rect.height, rawRadius: raw };
  });
}

async function boxOf(locator: Locator) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  });
}

async function boot(page: Page, path: string, content: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (w.__biaoyue_openFile__ as (a: string, b: string, t: string) => void)(
        p,
        c,
        p.split("/").pop() ?? p,
      );
    },
    [path, content],
  );
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    (
      w.__biaoyue_store__ as {
        getState: () => { setEditorMode: (m: string) => void };
      }
    )
      .getState()
      .setEditorMode("edit");
    (
      w.__biaoyue_editor_store__ as {
        getState: () => { setConfig: (c: Record<string, unknown>) => void };
      }
    )
      .getState()
      .setConfig({ selectionToolbar: "roulette" });
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function openWheel(page: Page): Promise<void> {
  await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
  await page.keyboard.press(HOTKEY);
  const wheel = page.locator(WHEEL);
  await expect(wheel).toBeVisible({ timeout: 3000 });
  if ((await wheel.getAttribute("data-form")) === "hub") {
    await wheel.locator('[data-testid="roulette-center"]').dblclick();
  }
}

test("自绘悬停提示共用同一胶囊外壳（按钮 / 轮盘扇区），页签名信息窗为 8px 矩形豁免", async ({
  page,
}) => {
  await boot(page, "/tmp/capsule-shell.md", DOC);
  await revealStatusBar(page);
  const tip = page.locator(".app-tip");
  const shells: Shell[] = [];

  // ① 按钮提示
  await page.getByTestId("home-entry").hover();
  await expect(tip).toBeVisible({ timeout: 3000 });
  shells.push(await shellOf(tip));
  expect(await tip.textContent()).not.toBe("");
  await shot(page, "button-tip");
  await page.mouse.move(900, 620);

  // ② 轮盘根扇区提示（spec E-22 场景：停在「转换」扇区出现「转换」提示）
  await openWheel(page);
  const wheel = page.locator(WHEEL);
  await wheel.locator('[data-sector="convert"]').hover();
  await expect(tip).toBeVisible({ timeout: 3000 });
  expect(await tip.textContent()).toBe("转换");
  await shot(page, "sector-tip");
  shells.push(await shellOf(tip));

  // ③ 二级单元提示
  await wheel.locator('[data-sector="convert"]').click({ force: true });
  const subSlot = wheel.locator('path[data-band="2"]').first();
  const subLabel = await subSlot.getAttribute("aria-label");
  await subSlot.hover();
  await expect(tip).toBeVisible({ timeout: 3000 });
  expect(await tip.textContent()).toBe(subLabel);
  shells.push(await shellOf(tip));

  // ④ 色条提示
  await wheel.locator('[data-sector="color"]').click({ force: true });
  const colorSwatch = wheel.locator(".sr-sec.sr-color-font").first();
  const colorLabel = await colorSwatch.getAttribute("aria-label");
  await colorSwatch.hover();
  await expect(tip).toBeVisible({ timeout: 3000 });
  expect(await tip.textContent()).toBe(colorLabel);
  await shot(page, "color-tip");
  shells.push(await shellOf(tip));

  // 关闭轮盘并清场，避免残留提示影响后续测量
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0, { timeout: 3000 });

  // ⑤ 页签名信息窗（tab-title-info-surface 1.1 / #1104）：E-22 的唯一豁免——
  // 8px 圆角矩形，不参与「同类提示共用胶囊常量」的相等断言
  const tab = page.locator("[data-tab-id]").first();
  await tab.hover();
  const info = page.getByTestId("tab-info-popover");
  await expect(info).toBeVisible({ timeout: 3000 });
  const infoShell = await shellOf(info);
  const radius8 = await page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--radius-8")
      .trim(),
  );
  expect(infoShell.rawRadius).toBe(radius8);
  expect(infoShell.radius).toBeLessThan(infoShell.height / 2);
  await shot(page, "tab-info-popover");
  await page.mouse.move(900, 620);
  await expect(info).toHaveCount(0, { timeout: 3000 });

  // 同一类胶囊提示外壳常量严格相等；每类计算圆角均 ≥ 高度一半；矩形节点数 = 0
  // （页签名信息窗已在 ⑤ 单独验为 8px 矩形豁免，不进入本集合）
  const radii = shells.map((s) => s.rawRadius);
  expect(new Set(radii).size).toBe(1);
  let rectangular = 0;
  for (const s of shells) {
    if (s.radius < s.height / 2) rectangular += 1;
  }
  expect(rectangular).toBe(0);
});

test("表格边界 pin 悬停点亮 2px 主色插入线，矩形外壳提示节点数为 0", async ({
  page,
}) => {
  const source = ["| A | B |", "| --- | --- |", "| 1 | 2 |", "| 3 | 4 |"].join(
    "\n",
  );
  await boot(page, "/tmp/capsule-pin.md", source);

  await page.locator(".cm-table-wrap").first().hover();
  const colPins = page.locator(".cm-table-pin-col");
  await expect(colPins).toHaveCount(3);
  await colPins.nth(1).hover();

  // 旧的热点气泡已随 table-interaction-refine 移除，改为 pin 自身的 2px 主色线。
  await expect
    .poll(async () =>
      colPins.nth(1).evaluate((el) => getComputedStyle(el, "::after").opacity),
    )
    .toBe("1");
  const indicator = await colPins.nth(1).evaluate((el) => {
    const cs = getComputedStyle(el, "::after");
    return {
      opacity: cs.opacity,
      width: cs.width,
      background: cs.backgroundColor,
    };
  });
  expect(indicator.opacity).toBe("1");
  expect(indicator.width).toBe("2px");
  expect(indicator.background).not.toBe("rgba(0, 0, 0, 0)");
  await shot(page, "pin-indicator");

  const rectangular = await page.evaluate(() => {
    const nodes = document.querySelectorAll(".app-tip");
    let bad = 0;
    for (const el of Array.from(nodes)) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const style = getComputedStyle(el);
      const raw =
        style.borderRadius.trim().split(/\s+/)[0] ?? style.borderRadius;
      if (parseFloat(raw) < rect.height / 2) bad += 1;
    }
    return bad;
  });
  expect(rectangular).toBe(0);
});

test("动态出现的带 title 元素：pointermove 兜底接管，不闪原生旧样式", async ({
  page,
}) => {
  await boot(page, "/tmp/capsule-dynamic.md", "普通段落");

  // 元素在指针已停留后才挂到指针下——不触发 pointerover，只触发 pointermove。
  await page.evaluate(() => {
    const btn = document.createElement("button");
    btn.id = "tip-dynamic";
    btn.type = "button";
    btn.title = "动态出现的提示";
    btn.textContent = "x";
    btn.style.cssText =
      "position:fixed;left:200px;top:200px;width:24px;height:24px;z-index:5000";
    document.body.append(btn);
  });
  const probe = page.locator("#tip-dynamic");
  const box = (await probe.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  // 原生 title 被摘除（无旧样式可闪），自绘胶囊接管。
  await expect
    .poll(async () => probe.getAttribute("title"))
    .toBeNull();
  await expect
    .poll(async () => probe.getAttribute("data-tip"))
    .toBe("动态出现的提示");
  const tip = page.locator(".app-tip");
  await expect(tip).toBeVisible({ timeout: 3000 });
  expect(await tip.textContent()).toBe("动态出现的提示");
  await shot(page, "dynamic-tip");
});

test("[#948] 600×400 视口下贴边宽提示不被视口裁切", async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 400 });
  await boot(page, "/tmp/capsule-narrow.md", "普通段落");

  // 贴左缘的触发元素 + 长标题：旧实现按固定 60px 夹点，320px 宽提示会左溢 ~100px
  await page.evaluate(() => {
    const btn = document.createElement("button");
    btn.id = "tip-probe-left";
    btn.type = "button";
    btn.title = "很长很长的提示文本，用于验证贴边时的锚点夹取".repeat(4);
    btn.textContent = "x";
    btn.style.cssText =
      "position:fixed;left:0;top:120px;width:24px;height:24px;z-index:5000";
    document.body.append(btn);
  });
  const probe = page.locator("#tip-probe-left");
  const box = (await probe.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  const tip = page.locator(".app-tip");
  await expect(tip).toBeVisible({ timeout: 3000 });
  const cls = (await tip.getAttribute("class")) ?? "";
  expect(cls).toMatch(/app-tip--(above|below)/);
  const t = await boxOf(tip);
  expect(t.left, "提示左缘越出视口").toBeGreaterThanOrEqual(-0.5);
  expect(t.right, "提示右缘越出视口").toBeLessThanOrEqual(600.5);
  expect(t.top, "提示上缘越出视口").toBeGreaterThanOrEqual(-0.5);
  expect(t.bottom, "提示下缘越出视口").toBeLessThanOrEqual(400.5);
});
