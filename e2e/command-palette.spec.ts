import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { readFileSync } from "node:fs";

/**
 * ⌘P 命令面板（plugin-invocation 1.1 / 设计 D6）。
 *
 * 四态（防退化守卫，WKWebView 差异不在 headless 断言范围）：
 * ① ⌘P 打开后面板「命令」分组条目数 ≥ 1；
 * ② 输入 `>` 前缀后结果不含文件 / 页签条目；
 * ③ Esc 关闭后残留节点数 = 0；
 * ④ 面板浮层几何用浮层级 token（圆角 12 / 行圆角 6 / `--shadow-panel`）。
 *
 * 走 e2e/mocks/tauri-mock.js；命令数据源为 `list_extensions` 的 commands 投影，
 * 由 node 侧读 `commands.default.json` 真值注入（避免 mock 常量漂移）。
 */

const MOD = process.platform === "darwin" ? "Meta" : "Control";
const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const COMMANDS_DEFAULT = JSON.parse(
  readFileSync(
    path.resolve(
      process.cwd(),
      "src-tauri/src/resources/commands.default.json",
    ),
    "utf8",
  ),
) as { commands: unknown[] };

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((commands) => {
    (
      window as unknown as { __biaoyue_command_catalog__?: unknown }
    ).__biaoyue_command_catalog__ = commands;
  }, COMMANDS_DEFAULT.commands);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        setState: (patch: Record<string, unknown>) => void;
      };
      __biaoyue_openFile__: (
        path: string,
        content: string,
        title?: string,
      ) => boolean;
    };
    w.__biaoyue_store__.setState({
      scene: "workspace",
      railState: "collapsed",
      recentFiles: [
        {
          path: "/lib/丙报告.md",
          title: "丙报告.md",
          openedAt: new Date().toISOString(),
          excerpt: "",
        },
      ],
    });
    w.__biaoyue_openFile__("/lib/甲文档.md", "# 甲文档\n\n正文。", "甲文档.md");
  });
}

async function openPalette(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+p`);
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible();
}

test("⌘P 打开：命令分组条目数 ≥ 1 且带描述副标题", async ({ page }) => {
  await boot(page);
  await openPalette(page);

  const commandGroup = page.locator('[data-quick-group="command"]');
  await expect(commandGroup).toBeVisible();
  const rows = commandGroup.locator('[data-testid="quick-open-row"]');
  expect(await rows.count()).toBeGreaterThanOrEqual(1);
  const subtitles = commandGroup.locator('[data-testid="quick-open-subtitle"]');
  await expect(subtitles.first()).toBeVisible();
  expect(await subtitles.count()).toBe(await rows.count());
  expect((await subtitles.first().textContent())?.trim()).not.toBe("");
});

test("`>` 前缀只搜命令：结果不含文件 / 页签条目", async ({ page }) => {
  await boot(page);
  await openPalette(page);

  const input = page.getByTestId("quick-open-input");
  await input.fill(">网格");

  const items = page.locator('[data-testid="quick-open-row"]');
  await expect(items.first()).toBeVisible();
  const count = await items.count();
  expect(count).toBeGreaterThan(0);
  for (let i = 0; i < count; i++) {
    await expect(items.nth(i)).toHaveAttribute("data-quick-kind", "command");
  }
  await expect(page.locator('[data-quick-group="tab"]')).toHaveCount(0);
  await expect(page.locator('[data-quick-group="recent"]')).toHaveCount(0);
});

test("Esc 关闭后面板残留节点数 = 0", async ({ page }) => {
  await boot(page);
  await openPalette(page);

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);
  expect(await page.locator('[data-testid="quick-open-row"]').count()).toBe(0);
});

test("面板浮层几何用浮层级 token（圆角 12 / 行圆角 6 / --shadow-panel）", async ({
  page,
}) => {
  await boot(page);
  await openPalette(page);

  const geometry = await page.evaluate(() => {
    const panel = document.querySelector(
      '[data-testid="quick-open"] > div',
    ) as HTMLElement | null;
    const row = document.querySelector(
      '[data-testid="quick-open-row"]',
    ) as HTMLElement | null;
    if (!panel || !row) return null;
    const cs = getComputedStyle(panel);
    const rs = getComputedStyle(row);
    return {
      panelRadius: cs.borderRadius,
      panelShadow: cs.boxShadow,
      rowRadius: rs.borderRadius,
    };
  });

  expect(geometry).not.toBeNull();
  expect(geometry!.panelRadius).toBe("12px");
  expect(geometry!.rowRadius).toBe("6px");
  // 面板阴影必须来自 --shadow-panel 变量值，而非临时 rgba 字面量。
  const tokenBoxShadow = await page.evaluate(() => {
    const probe = document.createElement("div");
    probe.style.boxShadow = "var(--shadow-panel)";
    document.body.appendChild(probe);
    const value = getComputedStyle(probe).boxShadow;
    probe.remove();
    return value;
  });
  expect(geometry!.panelShadow).toBe(tokenBoxShadow);
});
