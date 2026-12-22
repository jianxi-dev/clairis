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

const DEMO_PLUGIN_COMMANDS = [
  {
    id: "plugin:demo-pack:sample",
    label: "演示插件命令",
    icon: "sparkle",
    scope: "global",
    description: "来自 demo-pack 的演示命令",
    keywords: ["demo", "演示"],
    surfaces: ["palette"],
    pluginId: "demo-pack",
    source: "plugin",
    contexts: ["always"],
    priority: 5,
  },
  {
    id: "plugin:demo-pack:needs-selection",
    label: "演示选区命令",
    icon: "sparkle",
    scope: "global",
    description: "对选中文本生效",
    keywords: ["demo", "选区"],
    surfaces: ["palette"],
    pluginId: "demo-pack",
    source: "plugin",
    contexts: ["selection"],
    priority: 5,
  },
];

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((commands) => {
    (
      window as unknown as { __biaoyue_command_catalog__?: unknown }
    ).__biaoyue_command_catalog__ = commands;
  }, [...COMMANDS_DEFAULT.commands, ...DEMO_PLUGIN_COMMANDS]);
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

test("插件命令条目带插件名徽标", async ({ page }) => {
  await boot(page);
  await openPalette(page);

  const row = page.locator('[data-quick-id="plugin:demo-pack:sample"]');
  await expect(row).toBeVisible();
  await expect(
    row.locator('[data-testid="quick-open-source-badge"]'),
  ).toHaveText("demo-pack");
});

test("内置命令条目带「内置」徽标", async ({ page }) => {
  await boot(page);
  await openPalette(page);

  const row = page.locator('[data-quick-id="open-grid"]');
  await expect(row).toBeVisible();
  await expect(
    row.locator('[data-testid="quick-open-source-badge"]'),
  ).toHaveText("内置");
});

test("selection 命令无选中文本时禁用并显示原因，选中后恢复", async ({
  page,
}) => {
  await boot(page);
  await openPalette(page);

  const input = page.getByTestId("quick-open-input");
  await input.fill("演示选区命令");

  const row = page.locator('[data-quick-id="plugin:demo-pack:needs-selection"]');
  await expect(row).toHaveAttribute("data-disabled", "true");
  await expect(row.locator('[data-testid="quick-open-subtitle"]')).toContainText(
    "先选中文本",
  );

  // 面板关闭后切编辑模式，点正文全选，再开面板：此时已有选中文本 → 恢复可用。
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (mode: string) => void };
        };
      }
    ).__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").click();
  await page.keyboard.press(`${MOD}+a`);
  await openPalette(page);
  await page.getByTestId("quick-open-input").fill("演示选区命令");
  await expect(row).toHaveAttribute("data-disabled", "false");
  await expect(
    row.locator('[data-testid="quick-open-subtitle"]'),
  ).not.toContainText("先选中文本");
});

test("禁用命令 Enter 不执行（面板不关闭）", async ({ page }) => {
  await boot(page);
  await openPalette(page);

  const input = page.getByTestId("quick-open-input");
  await input.fill("演示选区命令");
  const row = page.locator('[data-quick-id="plugin:demo-pack:needs-selection"]');
  await expect(row).toHaveAttribute("data-disabled", "true");

  await page.keyboard.press("Enter");
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible();
});

test("既有 6 条命令经注册表执行行为不变（设置 / 网格）", async ({ page }) => {
  await boot(page);
  await openPalette(page);

  const input = page.getByTestId("quick-open-input");
  await input.fill("设置");
  await page.locator('[data-quick-id="open-settings"]').click();
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);

  await openPalette(page);
  await page.getByTestId("quick-open-input").fill("网格");
  await page.locator('[data-quick-id="open-grid"]').click();
  await expect(page.locator('[data-testid="grid"]')).toBeVisible();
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
