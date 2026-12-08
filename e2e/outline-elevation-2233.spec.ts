import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * #2233（editor-surface-batch21 / 3.3）C3 大纲浮层 elevation。
 *
 * 症状：大纲窗口与正文糊在一起，没有上下层感。
 * 根因：`.biaoyue-outline-panel`（editor.css）用存量 `--app-shadow`（与正文纸面
 * `.cm-editor .cm-content` 同一档），且与纸面同 `--app-surface` 底色、未钉住
 * `border:0` → 无分层感。设计系统 §5 规定浮层取 `--shadow-panel`。
 *
 * 验收（票面 AC + E-10 浮层分层 scenario）：
 * - 浮层计算 `box-shadow` 严格等于 `--shadow-panel` 解析值，且不等于正文纸面阴影；
 * - 钉住态与未钉住态浮层 `border-width` 均为 1px（outline-separation 起未钉住也收边）。
 *
 * 断言走真实 DOM 计算样式（QG-4 断言强度阶梯第 2 级「可见」+ 探针等值）。
 */

const APP_URL = "/";
const ART = path.resolve(process.cwd(), ".artifacts/2233");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

const DOC = [
  "# 第一章",
  "",
  "正文一。",
  "",
  "## 小节",
  "",
  "正文二。",
  "",
  "### 更细",
  "",
  "正文三。",
  "",
].join("\n");

test.beforeEach(() => {
  mkdirSync(ART, { recursive: true });
});

/** 写真实截图并登记到 state-coverage.json（QG-5 状态覆盖矩阵）。 */
async function shot(page: Page, name: string): Promise<void> {
  const file = path.join(ART, `${name}.png`);
  await page.screenshot({ path: file });
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ART,
      "--state",
      name,
      "--screenshot",
      file,
      "--assertion",
      "passed",
    ],
    { stdio: "ignore" },
  );
}

async function boot(page: Page, paneScale?: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (paneScale) {
    await page.addInitScript({
      content: `window.__biaoyue_pane_scale__ = ${JSON.stringify(paneScale)};`,
    });
  }
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/outline-elevation.md",
      body,
      "outline-elevation.md",
    );
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
}

/**
 * 读关键计算样式：浮层 box-shadow / border-width、正文纸面 box-shadow、
 * 以及临时探针元素上 `--shadow-panel` / `--app-shadow` 的解析值。
 * 探针法是 menu-floating.spec.ts 已验证的等值判据（不复制像素值）。
 */
function probe(page: Page) {
  return page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>(
      '[data-testid="outline-menu"]',
    );
    const paper = document.querySelector<HTMLElement>(".cm-editor .cm-content");
    const mk = (cssVar: string) => {
      const el = document.createElement("div");
      el.style.boxShadow = `var(${cssVar})`;
      document.body.appendChild(el);
      const v = getComputedStyle(el).boxShadow;
      el.remove();
      return v;
    };
    const pcs = panel ? getComputedStyle(panel) : null;
    const rcs = paper ? getComputedStyle(paper) : null;
    return {
      panelShadow: pcs?.boxShadow ?? null,
      panelBorderWidth: pcs?.borderTopWidth ?? null,
      paperShadow: rcs?.boxShadow ?? null,
      panelToken: mk("--shadow-panel"),
      legacyToken: mk("--app-shadow"),
    };
  });
}

test.describe("大纲浮层 elevation（#2233 / E-10 浮层分层）", () => {
  test("浮层阴影等于 --shadow-panel 且与正文纸面分层", async ({ page }) => {
    await boot(page);
    await page.getByTestId("outline-btn").hover();
    const panel = page.getByTestId("outline-menu");
    await expect(panel).toBeVisible();

    const s = await probe(page);
    // 分层：浮层阴影严格等于 §5 浮层档解析值，且不等于正文纸面阴影。
    expect(s.panelShadow).toBe(s.panelToken);
    expect(s.panelShadow).not.toBe(s.paperShadow);
    // 未钉住态也有 1px 边框（outline-separation）。
    expect(s.panelBorderWidth).toBe("1px");

    await shot(page, "01-unpinned");
  });

  test("钉住态浮层 1px 边框且阴影仍为浮层档", async ({ page }) => {
    await boot(page);
    await page.getByTestId("outline-btn").click();
    const panel = page.getByTestId("outline-menu");
    await expect(panel).toHaveAttribute("data-pinned", "true");

    const s = await probe(page);
    expect(s.panelBorderWidth).toBe("1px");
    expect(s.panelShadow).toBe(s.panelToken);
    expect(s.panelShadow).not.toBe(s.paperShadow);

    await shot(page, "02-pinned");
  });

  test("悬停项层级标识可见（hover 态）", async ({ page }) => {
    await boot(page);
    await page.getByTestId("outline-btn").hover();
    const panel = page.getByTestId("outline-menu");
    await expect(panel).toBeVisible();

    const item = panel.locator('[data-testid="outline-item-1"]');
    await item.hover();
    const level = item.locator(".biaoyue-outline-level");
    await expect(level).toBeVisible();

    await shot(page, "03-hover-item");
  });

  test("关爱缩放 ≠1 视图下浮层阴影仍为浮层档", async ({ page }) => {
    await boot(page, "xlarge");
    await page.getByTestId("outline-btn").click();
    const panel = page.getByTestId("outline-menu");
    await expect(panel).toBeVisible();

    const s = await probe(page);
    expect(s.panelShadow).toBe(s.panelToken);
    expect(s.panelShadow).not.toBe(s.paperShadow);

    await shot(page, "04-zoom-xlarge");
  });
});
