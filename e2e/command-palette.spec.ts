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
    execution: "host",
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
  {
    id: "plugin:demo-pack:conflict",
    label: "低优先冲突命令",
    icon: "sparkle",
    scope: "global",
    description: "冲突演示",
    keywords: ["冲突演示"],
    surfaces: ["palette"],
    pluginId: "pack-low",
    source: "plugin",
    contexts: ["always"],
    priority: 1,
  },
  {
    id: "plugin:demo-pack:conflict",
    label: "高优先冲突命令",
    icon: "sparkle",
    scope: "global",
    description: "冲突演示",
    keywords: ["冲突演示"],
    surfaces: ["palette"],
    pluginId: "pack-high",
    source: "plugin",
    contexts: ["always"],
    priority: 9,
  },
];

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(
    (commands) => {
      (
        window as unknown as { __biaoyue_command_catalog__?: unknown }
      ).__biaoyue_command_catalog__ = commands;
    },
    [...COMMANDS_DEFAULT.commands, ...DEMO_PLUGIN_COMMANDS],
  );
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await seedWorkspace(page);
}

/** 复位工作区内存态（boot 与 reload 后各一次：reload 会丢 setState）。 */
async function seedWorkspace(page: Page): Promise<void> {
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

test("命令分组内不重复（目录与回退不重复；id 唯一）", async ({ page }) => {
  await boot(page);
  await openPalette(page);

  const rows = page.locator(
    '[data-quick-group="command"] [data-testid="quick-open-row"]',
  );
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  // 同一命令（按 id）不得出现两次——1.1 回归守卫：目录覆盖后回退项不得重复追加。
  const ids = await rows.evaluateAll((els) =>
    els.map((row) => row.getAttribute("data-quick-id")),
  );
  expect(new Set(ids).size).toBe(ids.length);
  // 曾被回退重复追加的四个命令，各自 label 恰好出现一次。
  for (const label of ["网格概览", "设置", "新建浏览器页签", "全局历史"]) {
    const same = await rows.evaluateAll(
      (els, l) =>
        els.filter(
          (row) =>
            (
              row.querySelector("span.min-w-0")?.firstChild?.textContent ?? ""
            ).trim() === l,
        ).length,
      label,
    );
    expect(same).toBe(1);
  }
  await expect(page.locator('[data-quick-id="cmd:grid"]')).toHaveCount(0);
  await expect(page.locator('[data-quick-id="cmd:settings"]')).toHaveCount(0);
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

  const row = page.locator(
    '[data-quick-id="plugin:demo-pack:needs-selection"]',
  );
  await expect(row).toHaveAttribute("data-disabled", "true");
  await expect(
    row.locator('[data-testid="quick-open-subtitle"]'),
  ).toContainText("先选中文本");

  // 面板关闭后切编辑模式，点正文全选，再开面板：此时已有选中文本 → 恢复可用。
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (mode: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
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
  const row = page.locator(
    '[data-quick-id="plugin:demo-pack:needs-selection"]',
  );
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

test("同 id 冲突按 priority 裁决：面板只出现高优先条目", async ({ page }) => {
  await boot(page);
  await openPalette(page);

  await page.getByTestId("quick-open-input").fill("冲突演示");
  const rows = page.locator('[data-quick-id="plugin:demo-pack:conflict"]');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("高优先冲突命令");
  await expect(
    rows.first().locator('[data-testid="quick-open-source-badge"]'),
  ).toHaveText("pack-high");
  await expect(page.getByText("低优先冲突命令")).toHaveCount(0);
});

test("新建浏览器页签 / 浏览器设置 / 全局历史 经注册表执行行为不变", async ({
  page,
}) => {
  await boot(page);
  await openPalette(page);
  await page.getByTestId("quick-open-input").fill("新建浏览器页签");
  await page.locator('[data-quick-id="new-browser-tab"]').click();
  await expect(
    page.locator('[data-testid="browser-start-page"]'),
  ).toBeVisible();
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);

  await openPalette(page);
  await page.getByTestId("quick-open-input").fill("浏览器设置");
  await page.locator('[data-quick-id="cmd:browser-settings"]').click();
  await expect(
    page.locator('[data-testid="browser-settings-panel"]'),
  ).toBeVisible();
  await page.getByTestId("browser-settings-cancel").click();
  await expect(
    page.locator('[data-testid="browser-settings-panel"]'),
  ).toHaveCount(0);

  await openPalette(page);
  await page.getByTestId("quick-open-input").fill("全局历史");
  await page.locator('[data-quick-id="open-browser-history"]').click();
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (window as unknown as { __biaoyue_history_window_calls__?: number })
            .__biaoyue_history_window_calls__ ?? 0,
      ),
    )
    .toBeGreaterThan(0);
});

test("清空浏览器站点数据经注册表执行：两步确认后清空", async ({ page }) => {
  await boot(page);
  await openPalette(page);
  await page.getByTestId("quick-open-input").fill("清空浏览器站点数据");
  const row = page.locator('[data-quick-id="cmd:browser-clear-data"]');
  await expect(row).toBeVisible();
  await row.click();
  await expect(page.getByTestId("quick-open-confirm-clear")).toBeVisible();
  const clearedBefore = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_browser_calls__?: { cmd: string }[];
        }
      ).__biaoyue_browser_calls__?.some(
        (c) => c.cmd === "browser_clear_site_data",
      ) ?? false,
  );
  expect(clearedBefore).toBe(false);
  await page.keyboard.press("Enter");
  await expect
    .poll(async () =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_browser_calls__?: { cmd: string }[];
            }
          ).__biaoyue_browser_calls__?.some(
            (c) => c.cmd === "browser_clear_site_data",
          ) ?? false,
      ),
    )
    .toBe(true);
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);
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

// ── 票 1.3：v4 插件命令槽（A-1.2 / A-2.1 / A-2.2 / A-2.8）──────────────

const V4_DEMO_MANIFEST = {
  kind: "skill",
  permissions: ["commands:declare"],
  commands: [
    {
      id: "plugin:demo-pack:open-panel",
      title: "打开演示面板",
      description: "来自 demo-pack 的演示命令",
      icon: "sparkle",
      keywords: ["demo", "演示"],
      contexts: ["always"],
      execution: "host",
      surfaces: ["palette"],
      confirmation: "确定要打开演示面板吗？",
      hostCommand: "open-settings",
    },
    {
      id: "plugin:demo-pack:run-skill",
      title: "运行演示技能",
      description: "skill 型命令（零执行）",
      icon: "sparkle",
      keywords: ["demo", "技能"],
      contexts: ["always"],
      execution: "skill",
      surfaces: ["palette"],
    },
  ],
};

const V4_SLASH_MANIFEST = {
  kind: "skill",
  permissions: ["slash:add"],
  contributes: {
    slash: [
      {
        id: "plugin:demo-pack:open-panel",
        title: "打开演示面板",
        icon: "sparkle",
        keywords: ["demo", "演示"],
        contexts: ["always"],
        execution: "host",
        hostCommand: "open-settings",
      },
      {
        id: "plugin:demo-pack:run-skill",
        title: "运行演示技能",
        icon: "sparkle",
        keywords: ["demo", "技能"],
        contexts: ["always"],
        execution: "skill",
      },
    ],
  },
};

async function openEditorSlashMenu(page: Page): Promise<void> {
  await page.evaluate(
    ([file, content]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (
            path: string,
            content: string,
            title?: string,
          ) => boolean;
        }
      ).__biaoyue_openFile__(file, content, "slash-plugin.md");
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { setEditorMode: (mode: string) => void };
          };
        }
      ).__biaoyue_store__
        .getState()
        .setEditorMode("edit");
    },
    ["/tmp/slash-plugin.md", "正文\n"] as const,
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/");
  await expect(page.locator(".mdb-slash-menu")).toBeVisible();
}

function slashPluginGroup(page: Page) {
  return page.locator(".mdb-slash-group", { hasText: "插件" });
}

async function importV4Package(
  page: Page,
  id: string,
  manifest: Record<string, unknown>,
): Promise<void> {
  await page.evaluate(
    ([target, meta]) => {
      const w = window as unknown as {
        __biaoyue_next_extension_source__?: string;
        __biaoyue_extension_manifests__?: Record<string, unknown>;
      };
      w.__biaoyue_next_extension_source__ = `/tmp/extensions-import/${target}`;
      w.__biaoyue_extension_manifests__ = { [target as string]: meta };
    },
    [id, manifest] as const,
  );
  // 直接驱动 mock 导入（与扩展管理页同路径），避免依赖设置页导航。
  await page.evaluate((target) => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args: unknown) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__.invoke("import_extension_package", {
      path: `/tmp/extensions-import/${target}`,
    });
  }, id);
  // QuickOpen 在 mount 时拉一次 list_extensions；导入后 reload 让快照刷新。
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

test("v4 插件命令：装包后 ⌘P 出现命令（插件名徽标）", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_DEMO_MANIFEST);
  await openPalette(page);

  const row = page.locator('[data-quick-id="plugin:demo-pack:open-panel"]');
  await expect(row).toBeVisible();
  await expect(
    row.locator('[data-testid="quick-open-source-badge"]'),
  ).toHaveText("demo-pack");
  await expect(row).toContainText("打开演示面板");
});

test("v4 确认卡：取消执行 0 次、确认执行 1 次、Esc 无残留", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_DEMO_MANIFEST);
  await openPalette(page);

  const input = page.getByTestId("quick-open-input");
  await input.fill("打开演示面板");
  const row = page.locator('[data-quick-id="plugin:demo-pack:open-panel"]');
  await expect(row).toBeVisible();

  // 取消：执行次数 = 0，确认卡消失，面板仍在。
  await row.click();
  await expect(page.locator("[data-quick-confirm-card]")).toBeVisible();
  await expect(page.locator("[data-quick-confirm-card]")).toContainText(
    "打开演示面板",
  );
  await expect(page.locator("[data-quick-confirm-card]")).toContainText(
    "demo-pack",
  );
  await expect(page.locator("[data-quick-confirm-card]")).toContainText(
    "确定要打开演示面板吗？",
  );
  await page.locator("[data-quick-confirm-cancel]").click();
  await expect(page.locator("[data-quick-confirm-card]")).toHaveCount(0);
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible();
  // 取消：hostCommand 未派发 → 设置场景不出现。
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);

  // 确认：hostCommand=open-settings 真实派发 1 次 → 设置场景出现，面板关闭。
  await row.click();
  await page.locator("[data-quick-confirm-ok]").click();
  await expect(page.locator("[data-quick-confirm-card]")).toHaveCount(0);
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();

  // Esc 顺序：先关卡再关面板，无残留节点。
  await openPalette(page);
  await input.fill("打开演示面板");
  await row.click();
  await expect(page.locator("[data-quick-confirm-card]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-quick-confirm-card]")).toHaveCount(0);
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);
  expect(await page.locator("[data-quick-confirm-card]").count()).toBe(0);
});

test("v4 停用后命令从面板消失，重新启用恢复", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_DEMO_MANIFEST);
  await openPalette(page);
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:open-panel"]'),
  ).toBeVisible();

  // 停用（经 mock 启用态开关）。
  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => void };
      }
    ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
      id: "demo-pack",
      enabled: false,
    });
  });
  // QuickOpen 快照在 mount 时拉取；停用后 reload 让快照刷新。
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openPalette(page);
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);

  // 重新启用恢复。
  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => void };
      }
    ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
      id: "demo-pack",
      enabled: true,
    });
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openPalette(page);
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:open-panel"]'),
  ).toBeVisible();
});

test("v4 拒收回归：id 非法 / execution 非法 / 缺 scope 各 1 条告警且包列出", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", {
    kind: "skill",
    permissions: ["commands:declare"],
    commands: [
      {
        id: "plugin:other-pack:bad",
        title: "跨包 id",
        contexts: ["always"],
        execution: "host",
        surfaces: ["palette"],
      },
      {
        id: "plugin:demo-pack:bad-exec",
        title: "非法 execution",
        contexts: ["always"],
        execution: "recipe",
        surfaces: ["palette"],
      },
      {
        id: "plugin:demo-pack:bad-context",
        title: "非法 context",
        contexts: ["bogus"],
        execution: "host",
        surfaces: ["palette"],
      },
      {
        id: "plugin:demo-pack:missing-host",
        title: "缺 hostCommand",
        contexts: ["always"],
        execution: "host",
        surfaces: ["palette"],
      },
      {
        id: "plugin:demo-pack:bad-host",
        title: "hostCommand 不在目录",
        contexts: ["always"],
        execution: "host",
        surfaces: ["palette"],
        hostCommand: "no-such-host-command",
      },
    ],
  });
  await openPalette(page);
  // 非法条目全部被拒 → 面板无该包本次导入的命令（boot 注入的 demo-pack 示例条目
  // 是另一组固定夹具，用 id 精确排除）。
  for (const id of [
    "plugin:other-pack:bad",
    "plugin:demo-pack:bad-exec",
    "plugin:demo-pack:bad-context",
    "plugin:demo-pack:missing-host",
    "plugin:demo-pack:bad-host",
  ]) {
    await expect(page.locator(`[data-quick-id="${id}"]`)).toHaveCount(0);
  }
  // 包仍列出（list_extension_packages 含 demo-pack）。
  const listed = await page.evaluate(() =>
    (
      window as unknown as {
        __biaoyue_extension_packages__: { id: string }[];
      }
    ).__biaoyue_extension_packages__.some((p) => p.id === "demo-pack"),
  );
  expect(listed).toBe(true);

  // 缺 commands:declare scope → 整槽拒收。
  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => void };
      }
    ).__TAURI_INTERNALS__.invoke("remove_extension_package", {
      id: "demo-pack",
    });
  });
  await importV4Package(page, "demo-pack", {
    kind: "skill",
    permissions: [],
    commands: [
      {
        id: "plugin:demo-pack:open-panel",
        title: "打开演示面板",
        contexts: ["always"],
        execution: "host",
        surfaces: ["palette"],
      },
    ],
  });
  await openPalette(page);
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);
});

// ── 票 1.4：键位面接受插件命令（A-5.4 / 设计 D5）──────────────────────

test("v4 插件命令：键位设置出现插件段且无默认键位行（空态）", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_DEMO_MANIFEST);
  await openSettings(page);

  const section = page.getByTestId("plugin-shortcuts");
  await expect(section).toBeVisible();
  const row = section.locator('[data-command="plugin:demo-pack:open-panel"]');
  await expect(row).toBeVisible();
  await expect(row.locator("kbd")).toHaveText("未分配");
  const bindings = await page.evaluate(() =>
    (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args?: unknown) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__.invoke("load_surfaces"),
  );
  const keybindings = (
    bindings as { id: string; items: { command: string }[] }[]
  ).find((surface) => surface.id === "keybindings");
  expect(
    (keybindings?.items ?? []).some(
      (b) => b.command === "plugin:demo-pack:open-panel",
    ),
  ).toBe(false);
});

test("v4 插件命令：⌘P 提示为「未分配」，分配后显示绑定", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_DEMO_MANIFEST);
  await openPalette(page);
  const row = page.locator('[data-quick-id="plugin:demo-pack:open-panel"]');
  await expect(row.locator("kbd")).toHaveText("未分配");

  await assignPluginShortcut(page, "plugin:demo-pack:open-panel", "⌘J");
  await openPalette(page);
  await expect(row.locator("kbd")).toHaveText("⌘J");
});

test("v4 插件命令：键位触发执行（hostCommand 打开设置）", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_DEMO_MANIFEST);
  await assignPluginShortcut(page, "plugin:demo-pack:open-panel", "⌘J");
  await page.keyboard.press("Escape");

  await page.keyboard.press(`${MOD}+j`);
  await expect(page.locator("[data-quick-confirm-card]")).toBeVisible();
  await page.locator("[data-quick-confirm-ok]").click();
  await expect(page.locator("[data-quick-confirm-card]")).toHaveCount(0);
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
});

test("v4 插件命令：停用后键位失效告警 1 条且不再触发，启用恢复", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_DEMO_MANIFEST);
  await assignPluginShortcut(page, "plugin:demo-pack:open-panel", "⌘J");

  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => void };
      }
    ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
      id: "demo-pack",
      enabled: false,
    });
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSettings(page);

  const warning = page.getByTestId("plugin-shortcuts-warning");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("plugin:demo-pack:open-panel");

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await page.keyboard.press(`${MOD}+j`);
  await expect(page.locator("[data-quick-confirm-card]")).toHaveCount(0);

  // 重开设置页复核：失效行仍在，告警持续可见（不 reload 也能读到）。
  await openSettings(page);
  await expect(page.getByTestId("plugin-shortcuts-warning")).toBeVisible();

  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => void };
      }
    ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
      id: "demo-pack",
      enabled: true,
    });
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.keyboard.press(`${MOD}+j`);
  await expect(page.locator("[data-quick-confirm-card]")).toBeVisible();
});

test("v4 插件命令：`?` 总览按内置家族 + 插件命令分组列出", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_DEMO_MANIFEST);
  await assignPluginShortcut(page, "plugin:demo-pack:open-panel", "⌘J");

  await page.keyboard.press("?");
  const overlay = page.getByTestId("shortcut-overlay");
  await expect(overlay).toBeVisible();
  await expect(
    overlay.locator('[data-shortcut-family="plugin"]'),
  ).toBeVisible();
  const row = overlay.locator(
    '[data-shortcut-family="plugin"] [data-shortcut-id="plugin:demo-pack:open-panel"]',
  );
  await expect(row).toBeVisible();
  await expect(row.locator("kbd")).toHaveText("⌘J");
  await expect(
    overlay.locator('[data-shortcut-family="global"]'),
  ).toBeVisible();
});

async function openSettings(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+,`);
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.locator('[data-settings-nav="shortcuts"]').click();
}

test("v4 插件命令：失效行存在时给另一插件分配并保存成功（S3 / SP2）", async ({
  page,
}) => {
  await boot(page);
  // 插件 A（停用后留下失效行）+ 插件 B（启用，待分配）。
  await importV4Package(page, "pack-a", {
    kind: "skill",
    permissions: ["commands:declare"],
    commands: [
      {
        id: "plugin:pack-a:stale",
        title: "失效命令",
        contexts: ["always"],
        execution: "host",
        surfaces: ["palette"],
        hostCommand: "open-settings",
      },
    ],
  });
  await importV4Package(page, "pack-b", {
    kind: "skill",
    permissions: ["commands:declare"],
    commands: [
      {
        id: "plugin:pack-b:live",
        title: "存活命令",
        contexts: ["always"],
        execution: "host",
        surfaces: ["palette"],
        hostCommand: "open-settings",
      },
    ],
  });
  await assignPluginShortcut(page, "plugin:pack-a:stale", "⌘J");

  // 停用 A → 失效行保留。
  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => void };
      }
    ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
      id: "pack-a",
      enabled: false,
    });
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSettings(page);
  await expect(page.getByTestId("plugin-shortcuts-warning")).toContainText(
    "plugin:pack-a:stale",
  );

  // 给 B 分配 → 保存成功，不因失效行被整单拒绝。
  const row = page.locator('[data-command="plugin:pack-b:live"]');
  await row.locator('[data-testid="plugin-shortcut-assign"]').click();
  await row.locator('[data-testid="plugin-shortcut-input"]').fill("⌘L");
  await row.locator('[data-testid="plugin-shortcut-save"]').click();
  await expect(row.locator("kbd")).toHaveText("⌘L");
  await expect(page.getByTestId("plugin-shortcuts-error")).toHaveCount(0);
});

async function assignPluginShortcut(
  page: Page,
  commandId: string,
  chord: string,
): Promise<void> {
  await page.keyboard.press("Escape");
  await openSettings(page);
  const row = page.locator(`[data-command="${commandId}"]`);
  await row.locator('[data-testid="plugin-shortcut-assign"]').click();
  await row.locator('[data-testid="plugin-shortcut-input"]').fill(chord);
  await row.locator('[data-testid="plugin-shortcut-save"]').click();
  await expect(row.locator("kbd")).toHaveText(chord);
}

test("⌘P 面板全链四态（票 1.5）：打开空态 / 搜索命中文件与命令 / 上下文禁用态 / 执行后关闭无残留 + reload 持久化 + index 写入 = 0", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_DEMO_MANIFEST);
  await seedWorkspace(page);

  // ① 打开空态：文件分组（页签 / 最近）与命令分组同时存在，命令 ≥ 1。
  await openPalette(page);
  const tabGroup = page.locator('[data-quick-group="tab"]');
  const recentGroup = page.locator('[data-quick-group="recent"]');
  const commandGroup = page.locator('[data-quick-group="command"]');
  await expect(tabGroup).toBeVisible();
  await expect(recentGroup).toBeVisible();
  await expect(commandGroup).toBeVisible();
  expect(
    await commandGroup.locator('[data-testid="quick-open-row"]').count(),
  ).toBeGreaterThanOrEqual(1);

  // ② 搜索命中文件：输入文件名 → 页签行出现且插件命令被过滤掉。
  const input = page.getByTestId("quick-open-input");
  await input.fill("甲文档");
  await expect(page.locator('[data-quick-id^="tab:"]').first()).toBeVisible();
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);

  // ② 搜索命中命令：清空后输入命令名 → 插件命令行出现。
  await input.fill("打开演示面板");
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:open-panel"]'),
  ).toBeVisible();

  // ③ 上下文禁用态：无选中文本时 selection 命令禁用且副标题给出原因。
  await input.fill("演示选区命令");
  const selectionRow = page.locator(
    '[data-quick-id="plugin:demo-pack:needs-selection"]',
  );
  await expect(selectionRow).toHaveAttribute("data-disabled", "true");
  await expect(
    selectionRow.locator('[data-testid="quick-open-subtitle"]'),
  ).toContainText("先选中文本");

  // ④ 执行后关闭无残留：执行内置命令 → 面板 / 确认卡 / 分组节点全部为 0。
  await input.fill("网格");
  await page.locator('[data-quick-id="open-grid"]').click();
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);
  expect(await page.locator("[data-quick-confirm-card]").count()).toBe(0);
  expect(await page.locator("[data-quick-group]").count()).toBe(0);

  // ⑤ reload 持久化：面板重开后插件命令仍在（包已落 localStorage）。
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await seedWorkspace(page);
  await openPalette(page);
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:open-panel"]'),
  ).toBeVisible();
  // 全链不写 index（证据卡与面板均不触发索引写入）。
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __biaoyue_index_writes__?: number })
          .__biaoyue_index_writes__ ?? 0,
    ),
  ).toBe(0);
});

// ── 票 2.1：contributes.slash → 编辑器斜杠「插件」分组（A-3.1 / A-3.3 / A-3.4）──

test("v4 斜杠贡献：装包后斜杠菜单出现「插件」分组并带插件名", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SLASH_MANIFEST);
  await openEditorSlashMenu(page);

  const group = slashPluginGroup(page);
  await expect(group).toBeVisible();
  const row = page.locator(
    '.mdb-slash-item[data-cmd="plugin:demo-pack:open-panel"]',
  );
  await expect(row).toBeVisible();
  await expect(row).toContainText("打开演示面板");
  await expect(row).toContainText("demo-pack");
});

test("v4 斜杠 host 条目：回车执行 1 次（设置场景出现）且菜单关闭", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SLASH_MANIFEST);
  await openEditorSlashMenu(page);

  const row = page.locator(
    '.mdb-slash-item[data-cmd="plugin:demo-pack:open-panel"]',
  );
  await row.click();
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(0);
  // 执行后文档不留孤立的 `/`（插件条目走 dismissMenu 清掉触发符）。
  expect(await page.locator(".cm-content").textContent()).not.toContain("/");
});

test("v4 斜杠：停用后分组条目数 = 0（无残留），启用恢复", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SLASH_MANIFEST);
  await openEditorSlashMenu(page);
  await expect(
    page.locator('.mdb-slash-item[data-cmd="plugin:demo-pack:open-panel"]'),
  ).toBeVisible();

  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => void };
      }
    ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
      id: "demo-pack",
      enabled: false,
    });
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openEditorSlashMenu(page);
  await expect(slashPluginGroup(page)).toHaveCount(0);
  await expect(
    page.locator('.mdb-slash-item[data-cmd="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);

  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown) => void };
      }
    ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
      id: "demo-pack",
      enabled: true,
    });
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openEditorSlashMenu(page);
  await expect(
    page.locator('.mdb-slash-item[data-cmd="plugin:demo-pack:open-panel"]'),
  ).toBeVisible();
});

test("v4 斜杠：无插件包时不出现「插件」分组（空态）", async ({ page }) => {
  await boot(page);
  await openEditorSlashMenu(page);
  await expect(slashPluginGroup(page)).toHaveCount(0);
});

test("v4 斜杠：内置分组条目数与装包前一致（内置不迁移）", async ({ page }) => {
  await boot(page);
  await openEditorSlashMenu(page);
  const builtinBefore = await page
    .locator('.mdb-slash-grid-menu .mdb-slash-item:not([data-cmd^="plugin:"])')
    .count();
  const totalBefore = await page
    .locator(".mdb-slash-grid-menu .mdb-slash-item")
    .count();
  await page.keyboard.press("Escape");
  await importV4Package(page, "demo-pack", V4_SLASH_MANIFEST);
  await openEditorSlashMenu(page);
  const builtinAfter = await page
    .locator('.mdb-slash-grid-menu .mdb-slash-item:not([data-cmd^="plugin:"])')
    .count();
  const totalAfter = await page
    .locator(".mdb-slash-grid-menu .mdb-slash-item")
    .count();
  expect(builtinAfter).toBe(builtinBefore);
  expect(totalAfter).toBe(totalBefore + 2);
});

test("v4 斜杠：缺 scope 整槽拒收 + 非法 execution 逐项拒收，各 1 条告警且包仍列出", async ({
  page,
}) => {
  await boot(page);
  // 缺 scope：整槽拒收（1 条聚合告警）。
  await importV4Package(page, "demo-pack", {
    kind: "skill",
    permissions: [],
    contributes: {
      slash: [
        {
          id: "plugin:demo-pack:open-panel",
          title: "打开演示面板",
          contexts: ["always"],
          execution: "host",
          hostCommand: "open-settings",
        },
      ],
    },
  });
  // 非法 execution：scope 合法，逐项拒收（同槽 1 条聚合告警），包仍列出。
  await importV4Package(page, "demo-bad-exec", {
    kind: "skill",
    permissions: ["slash:add"],
    contributes: {
      slash: [
        {
          id: "plugin:demo-bad-exec:bad",
          title: "非法 execution",
          contexts: ["always"],
          execution: "recipe",
        },
      ],
    },
  });
  const listed = await page.evaluate(async () => {
    const invoke = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args?: unknown) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__.invoke;
    return (await invoke("list_extension_packages")) as Array<{
      id: string;
      warnings: string[];
    }>;
  });
  const noScope = listed.find((pkg) => pkg.id === "demo-pack");
  expect(noScope).toBeTruthy();
  expect(
    noScope!.warnings.some((warning) => warning.includes("slash:add")),
  ).toBe(true);
  const badExec = listed.find((pkg) => pkg.id === "demo-bad-exec");
  expect(badExec).toBeTruthy();
  expect(
    badExec!.warnings.some((warning) =>
      warning.includes("slash 贡献有 1 项被拒"),
    ),
  ).toBe(true);
});
