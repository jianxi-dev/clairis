import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/**
 * outline-separation（用户反馈：大纲或加强边框线深度，降低窗口内容的颜色深度，
 * 能与正文颜色有区分就好，不要调整其他的）。
 *
 * 验收（E-10 浮层分层 / 浮层内容色阶）：
 * - 未钉住与钉住态浮层 border-width = 1px，border-color 等于 `--app-border-strong`
 *   解析值，且不等于浮层 background-color；
 * - 条目默认 color 等于 `--app-text-3` 解析值，且不等于 `--app-text`；
 * - 悬停项与 data-current 项 color 等于 `--app-text`；
 * - 其余浮层性质不变：box-shadow 仍等于 `--shadow-panel`。
 *
 * 断言走真实 DOM 计算样式（QG-4 第 2 级「可见」+ 探针等值）。
 */

const APP_URL = "/";
const ART = path.resolve(process.cwd(), ".artifacts/outline-separation");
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

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/outline-separation.md",
      body,
      "outline-separation.md",
    );
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  }, DOC);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(400);
}

/** 临时探针元素上 CSS 变量的解析值（等值判据，不复制像素值）。 */
function probeToken(page: Page, token: string, cssProp: string): Promise<string> {
  return page.evaluate(
    ([name, prop]) => {
      const el = document.createElement("div");
      (el.style as unknown as Record<string, string>)[prop] = `var(${name})`;
      document.body.appendChild(el);
      const v = (getComputedStyle(el) as unknown as Record<string, string>)[prop];
      el.remove();
      return v;
    },
    [token, cssProp],
  );
}

interface PanelStyle {
  borderWidth: string;
  borderColor: string;
  background: string;
  shadow: string;
}

function readPanel(page: Page): Promise<PanelStyle> {
  return page.evaluate(() => {
    const panel = document.querySelector<HTMLElement>(
      '[data-testid="outline-menu"]',
    )!;
    const cs = getComputedStyle(panel);
    return {
      borderWidth: cs.borderTopWidth,
      borderColor: cs.borderTopColor,
      background: cs.backgroundColor,
      shadow: cs.boxShadow,
    };
  });
}

function readItemColor(page: Page, index: number): Promise<string> {
  return page.evaluate((i) => {
    const item = document.querySelector<HTMLElement>(
      `[data-testid="outline-item-${i}"]`,
    )!;
    return getComputedStyle(item).color;
  }, index);
}

test.describe("大纲浮层边框与内容色阶（outline-separation）", () => {
  test("未钉住态：1px --app-border-strong 边框且与底色不同", async ({ page }) => {
    await boot(page);
    await page.getByTestId("outline-btn").hover();
    const panel = page.getByTestId("outline-menu");
    await expect(panel).toBeVisible();

    const s = await readPanel(page);
    const strong = await probeToken(page, "--app-border-strong", "borderTopColor");
    expect(s.borderWidth).toBe("1px");
    expect(s.borderColor).toBe(strong);
    expect(s.borderColor).not.toBe(s.background);

    await shot(page, "01-unpinned");
  });

  test("钉住态：边框仍为 --app-border-strong，阴影不变", async ({ page }) => {
    await boot(page);
    await page.getByTestId("outline-btn").click();
    const panel = page.getByTestId("outline-menu");
    await expect(panel).toHaveAttribute("data-pinned", "true");

    const s = await readPanel(page);
    const strong = await probeToken(page, "--app-border-strong", "borderTopColor");
    const panelShadow = await probeToken(page, "--shadow-panel", "boxShadow");
    expect(s.borderWidth).toBe("1px");
    expect(s.borderColor).toBe(strong);
    expect(s.borderColor).not.toBe(s.background);
    expect(s.shadow).toBe(panelShadow);

    await shot(page, "02-pinned");
  });

  test("条目默认色阶为 --app-text-3，不等于正文色", async ({ page }) => {
    await boot(page);
    await page.getByTestId("outline-btn").hover();
    const panel = page.getByTestId("outline-menu");
    await expect(panel).toBeVisible();

    const text3 = await probeToken(page, "--app-text-3", "color");
    const text = await probeToken(page, "--app-text", "color");
    const itemColor = await readItemColor(page, 2);
    expect(itemColor).toBe(text3);
    expect(itemColor).not.toBe(text);

    await shot(page, "03-item-default");
  });

  test("悬停项与当前项提亮到正文色", async ({ page }) => {
    await boot(page);
    await page.getByTestId("outline-btn").hover();
    const panel = page.getByTestId("outline-menu");
    await expect(panel).toBeVisible();

    const text = await probeToken(page, "--app-text", "color");

    const current = panel.locator('[data-testid="outline-item-0"]');
    await expect(current).toHaveAttribute("data-current", "true");
    expect(await readItemColor(page, 0)).toBe(text);

    const hovered = panel.locator('[data-testid="outline-item-1"]');
    await hovered.hover();
    expect(await readItemColor(page, 1)).toBe(text);

    await shot(page, "04-hover-current");
  });
});
