import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { readFileSync } from "node:fs";

/**
 * 选区贡献点（plugin-invocation 2.3 / 设计 D7 / A-3.2–A-3.4）。
 *
 * ① 选中文本 → 胶囊出现插件动作（带插件名徽标）；清空选区 → 动作消失无残留；
 * ② 无选中（空态）→ 动作不出现；
 * ③ host 型点击 → 经统一注册表执行 1 次（设置场景出现）；
 * ④ skill 型点击 → 右侧栏打开并进入技能回合（data-agent-skill-badge）；
 * ⑤ 停用包 → 动作数 = 0，重新启用恢复；
 * ⑥ 缺 selection:add scope → 拒收 1 条告警且包仍列出。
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

const V4_SELECTION_MANIFEST = {
  name: "演示包",
  kind: "skill",
  permissions: ["selection:add", "commands:declare"],
  contributes: {
    selection: [
      {
        id: "plugin:demo-pack:open-panel",
        title: "打开演示面板",
        icon: "sparkle",
        keywords: ["demo", "演示"],
        contexts: ["selection"],
        execution: "host",
        hostCommand: "open-settings",
      },
      {
        id: "plugin:demo-pack:run-skill",
        title: "运行演示技能",
        icon: "sparkle",
        keywords: ["demo", "技能"],
        contexts: ["selection"],
        execution: "skill",
        skillName: "演示技能",
      },
    ],
  },
  skills: [
    {
      name: "演示技能",
      description: "选区入口演示技能",
      triggers: ["演示"],
    },
  ],
};

const V4_SELECTION_NO_SCOPE_MANIFEST = {
  name: "缺权限包",
  kind: "skill",
  permissions: [],
  contributes: {
    selection: [
      {
        id: "plugin:demo-pack:open-panel",
        title: "打开演示面板",
        icon: "sparkle",
        keywords: [],
        contexts: ["selection"],
        execution: "host",
        hostCommand: "open-settings",
      },
    ],
  },
};

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((commands) => {
    (
      window as unknown as { __biaoyue_command_catalog__?: unknown }
    ).__biaoyue_command_catalog__ = commands;
  }, COMMANDS_DEFAULT.commands);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await seedWorkspace(page);
}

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
          path: "/lib/甲文档.md",
          title: "甲文档.md",
          openedAt: new Date().toISOString(),
          excerpt: "",
        },
      ],
    });
    w.__biaoyue_openFile__(
      "/tmp/selection-capsule.md",
      "# 标题\n\n第一段正文\n",
      "selection-capsule.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("edit");
    w.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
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
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await seedWorkspace(page);
}

async function selectText(page: Page): Promise<void> {
  // 三击选行（与既有选区胶囊 e2e 同路径，触发「选中文本即现」）。
  await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
  const capsule = page.locator('[data-testid="selection-capsule"]');
  await expect(capsule).toBeVisible({ timeout: 3000 });
}

test("选中文本 → 胶囊出现插件动作（带插件名）；清空选区 → 消失无残留", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SELECTION_MANIFEST);

  await selectText(page);
  const hostBtn = page.locator(
    '.capsule-btn[data-action="plugin:demo-pack:open-panel"]',
  );
  await expect(hostBtn).toBeVisible();
  await expect(hostBtn).toContainText("演示包");

  // 清空选区：点行首空白折叠光标 → 胶囊整体消失，插件动作无残留节点。
  await page.locator(".cm-line").nth(2).click({ clickCount: 1 });
  await expect(page.locator('[data-testid="selection-capsule"]')).toHaveCount(
    0,
  );
  await expect(
    page.locator('.capsule-btn[data-action="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);
});

test("无选中（空态）→ 插件动作不出现", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SELECTION_MANIFEST);

  await page.locator(".cm-content").click();
  await page.waitForTimeout(200);
  await expect(
    page.locator('.capsule-btn[data-action="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);
});

test("host 型动作点击经统一注册表执行 1 次（设置场景出现）", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SELECTION_MANIFEST);

  // open-settings 的执行体由 QuickOpen mount 注册（既有架构约束，与 ⌘P 入口同）。
  await page.keyboard.press(`${MOD}+p`);
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible();
  await page.keyboard.press("Escape");

  await selectText(page);
  await page
    .locator('.capsule-btn[data-action="plugin:demo-pack:open-panel"]')
    .click();
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
});

test("skill 型动作点击打开右侧栏并进入技能回合", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SELECTION_MANIFEST);

  await selectText(page);
  await page
    .locator('.capsule-btn[data-action="plugin:demo-pack:run-skill"]')
    .click();

  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  // 与 2.2 斜杠入口同口径：入口只置 pendingSkill（回合标注在发出消息后出现）。
  const pending = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_ai_store__?: {
            getState: () => {
              pendingSkill: {
                name: string;
                pluginId: string;
                pluginName: string;
              } | null;
            };
          };
        }
      ).__biaoyue_ai_store__?.getState().pendingSkill ?? null,
  );
  expect(pending).not.toBeNull();
  expect(pending!.name).toBe("演示技能");
  expect(pending!.pluginId).toBe("demo-pack");
  expect(pending!.pluginName).toBe("演示包");
});

test("停用包 → 动作数 = 0，重新启用恢复", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SELECTION_MANIFEST);

  await selectText(page);
  await expect(
    page.locator('.capsule-btn[data-action="plugin:demo-pack:open-panel"]'),
  ).toBeVisible();

  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args: unknown) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
      id: "demo-pack",
      enabled: false,
    });
    window.dispatchEvent(new CustomEvent("extensions-changed"));
  });
  await expect(
    page.locator('.capsule-btn[data-action="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);

  await page.evaluate(() => {
    (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args: unknown) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
      id: "demo-pack",
      enabled: true,
    });
    window.dispatchEvent(new CustomEvent("extensions-changed"));
  });
  await selectText(page);
  await expect(
    page.locator('.capsule-btn[data-action="plugin:demo-pack:open-panel"]'),
  ).toBeVisible();
});

test("缺 selection:add scope → 拒收 1 条告警且包仍列出", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SELECTION_NO_SCOPE_MANIFEST);

  // 包仍列出（list_extension_packages 可见）。
  const listed = (await page.evaluate(() =>
    (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args?: unknown) => Promise<unknown>;
        };
      }
    ).__TAURI_INTERNALS__.invoke("list_extension_packages"),
  )) as Array<{ id: string; warnings: string[] }>;
  const pkg = listed.find((entry) => entry.id === "demo-pack");
  expect(pkg).toBeDefined();
  expect(
    pkg!.warnings.some((warning) => warning.includes("selection:add")),
  ).toBe(true);

  // 胶囊无该动作（整槽拒收）。
  await selectText(page);
  await expect(
    page.locator('.capsule-btn[data-action="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);
});
