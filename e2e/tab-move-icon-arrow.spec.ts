import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ICONS } from "../src/ui/icons";

/**
 * #1855 / editor-surface-batch24 4.2（E3 / A-11.1）：
 * - 「移动到…」图标为纯右折箭头（单一 path，非文件夹 + 箭头两段）
 * - 与「打开文件位置」（locate）零 path 共用
 * - 关闭菜单重开仍为纯右折箭头（无旧两段残留）
 *
 * 走真实右键菜单渲染 + 计算 `d` 路径；截图落 `.artifacts/1855/`。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/1855");

test.beforeAll(() => {
  mkdirSync(ART, { recursive: true });
});

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__("/tmp/1855.md", "# 标题\n\n正文。", "1855.md");
  });
  await expect
    .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
    .toBeGreaterThan(0);
}

async function openTabMenu(page: Page): Promise<void> {
  await page.locator('[role="tab"]').first().click({ button: "right" });
  await expect(page.locator("[data-tab-menu]")).toHaveCount(1);
}

async function closeTabMenu(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-tab-menu]")).toHaveCount(0);
}

async function iconPaths(page: Page, item: string): Promise<string[]> {
  return page
    .locator(`[data-menu-item="${item}"] svg path`)
    .evaluateAll((els) => els.map((e) => e.getAttribute("d") ?? ""));
}

/** 两套源里 moveTo 的 path 值（TS 表 + Rust 默认 JSON），归一化为数组。 */
function sourcePaths(): { ts: string[]; json: string[] } {
  const def = ICONS.moveTo;
  const ts = def.parts
    ? def.parts.flatMap((p) => [p.d, p.s]).filter((v): v is string => !!v)
    : [def.d, def.s].filter((v): v is string => !!v);
  const json = JSON.parse(
    readFileSync("src-tauri/src/resources/icons.default.json", "utf8"),
  ).items.find((i: { key: string }) => i.key === "moveTo");
  const jsonPaths = json.parts
    ? json.parts
        .flatMap((p: { d?: string; s?: string }) => [p.d, p.s])
        .filter(Boolean)
    : [json.d, json.s].filter(Boolean);
  return { ts, json: jsonPaths };
}

test.describe("「移动到…」纯右折箭头（A-11.1 / #1855）", () => {
  test("菜单项图标 d 为纯右折箭头，与两套源同值", async ({ page }) => {
    await boot(page);
    await openTabMenu(page);

    const icon = page.locator('[data-menu-item="moveTo"] svg');
    await expect(icon).toHaveAttribute("data-icon", "moveTo");

    const rendered = await iconPaths(page, "moveTo");
    expect(rendered).toHaveLength(1);
    expect(rendered[0].trim().length).toBeGreaterThan(0);

    const { ts, json } = sourcePaths();
    expect(ts, "TS 源应为单段").toHaveLength(1);
    expect(json, "JSON 源应为单段").toHaveLength(1);
    expect(ts[0], "两套源逐字一致").toBe(json[0]);
    expect(rendered[0], "菜单渲染 d 与源同值").toBe(ts[0]);

    // 纯右折箭头：一条 path 内含拐角弧线（a5 5）与箭头两翼。
    expect(rendered[0]).toContain("a5 5 0 0 1 5 5");
    expect(rendered[0]).not.toContain("h5l1.8");
    expect(rendered[0]).not.toContain("l2.6 2.6");

    await shot(page, "01-move-icon-arrow");
  });

  test("与「打开文件位置」图标 path 集合无交集", async ({ page }) => {
    await boot(page);
    await openTabMenu(page);

    const move = await iconPaths(page, "moveTo");
    const reveal = await iconPaths(page, "reveal");
    expect(move.length).toBeGreaterThan(0);
    expect(reveal.length).toBeGreaterThan(0);
    expect(move.join("|")).not.toBe(reveal.join("|"));
    for (const d of reveal) {
      expect(move, "移动到与打开文件位置共用 path").not.toContain(d);
    }

    await shot(page, "02-distinct-from-reveal");
  });

  test("关闭菜单重开后仍为新 path（无旧两段残留）", async ({ page }) => {
    await boot(page);
    await openTabMenu(page);
    const first = await iconPaths(page, "moveTo");

    await closeTabMenu(page);
    await openTabMenu(page);
    const second = await iconPaths(page, "moveTo");

    expect(second).toEqual(first);
    expect(second).toHaveLength(1);
    expect(second[0]).toContain("a5 5 0 0 1 5 5");
    expect(second[0]).not.toContain("h5l1.8");
    expect(second[0]).not.toContain("l2.6 2.6");

    await shot(page, "03-reopen-same-arrow");
  });

  test("悬停「移动到…」项时图标仍为纯右折箭头（高亮态）", async ({ page }) => {
    await boot(page);
    await openTabMenu(page);

    const item = page.locator('[data-menu-item="moveTo"]');
    const icon = item.locator("svg");
    await expect(icon).toHaveAttribute("data-icon", "moveTo");

    // 悬停到菜单项上：触发 hover:bg-[var(--app-sunken)] 高亮态。
    await item.hover();
    await expect(item).toBeVisible();

    // 高亮态下计算样式确实切换（证明悬停态真实生效，而非仅鼠标坐标）。
    const bg = await item.evaluate(
      (el) => getComputedStyle(el).backgroundColor,
    );
    expect(bg, "悬停态背景应已切换").not.toBe("rgba(0, 0, 0, 0)");

    // 高亮态下渲染 path 仍为新的纯右折箭头，且与源同值。
    const rendered = await iconPaths(page, "moveTo");
    expect(rendered).toHaveLength(1);
    const { ts } = sourcePaths();
    expect(rendered[0], "悬停态 d 与源同值").toBe(ts[0]);
    expect(rendered[0]).toContain("a5 5 0 0 1 5 5");
    expect(rendered[0]).not.toContain("h5l1.8");
    expect(rendered[0]).not.toContain("l2.6 2.6");

    await shot(page, "04-move-icon-hover");
  });
});
