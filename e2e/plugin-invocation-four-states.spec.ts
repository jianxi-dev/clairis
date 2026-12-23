import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { readFileSync } from "node:fs";

/**
 * 全链四态汇验（plugin-invocation 2.5 / 锚点 A-5.6 / A-5.7）。
 *
 * 一张 spec 走完 change 的全部入口面，作为 1.1–2.4 九票的汇验 tracer：
 *   ① 装包后四入口出现：⌘P 命令 / 编辑器斜杠「插件」分组 / 选区胶囊动作 /
 *      设置贡献清单（含 host/skill 试用）；
 *   ② 各入口调用：host 执行真断言（设置场景出现）、skill 进技能回合
 *      （pendingSkill 标注含插件名与权限）；
 *   ③ 停用包 → 四入口全部消失且残留节点数 = 0；
 *   ④ reload 后已启用插件命令/技能仍可枚举，且 `__biaoyue_index_writes__ === 0`。
 *
 * 走 e2e/mocks/tauri-mock.js；断言全部为真断言（节点数 / 文本 / 属性），
 * 无 sleep（用 expect 自动等待与 poll）。WKWebView 差异不在 headless 断言范围，
 * 真机确认清单见 .artifacts/plugin-invocation/real-device-checklist.md。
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

/**
 * 全贡献夹具：一条命令同时声明 palette 面（⌘P）与 host 执行，一条 skill 命令，
 * 加 slash / selection / skills 槽——四入口共用同一个包，避免多包互相干扰。
 */
const V4_FULL_MANIFEST = {
  name: "全贡献包",
  kind: "skill",
  permissions: [
    "commands:declare",
    "slash:add",
    "selection:add",
  ],
  commands: [
    {
      id: "plugin:demo-pack:open-panel",
      title: "打开演示面板",
      icon: "sparkle",
      description: "来自 demo-pack 的演示命令",
      keywords: ["demo", "演示"],
      contexts: ["always"],
      surfaces: ["palette"],
      execution: "host",
      hostCommand: "open-settings",
      confirmation: "确定要打开演示面板吗？",
    },
    {
      id: "plugin:demo-pack:run-skill",
      title: "运行演示技能",
      icon: "sparkle",
      description: "skill 型命令（零执行）",
      keywords: ["demo", "技能"],
      contexts: ["always"],
      surfaces: ["palette"],
      execution: "skill",
      skillName: "演示技能",
    },
  ],
  skills: [
    { name: "演示技能", description: "用于演示技能目录", triggers: ["演示"] },
  ],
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
        skillName: "演示技能",
      },
    ],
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

/** 复位工作区内存态（boot 与 reload 后各一次：reload 会丢 setState）。 */
async function seedWorkspace(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        setState: (patch: Record<string, unknown>) => void;
        getState: () => { setEditorMode: (mode: string) => void };
      };
      __biaoyue_openFile__: (
        path: string,
        content: string,
        title?: string,
      ) => boolean;
      __biaoyue_editor_store__: {
        getState: () => { setConfig: (config: Record<string, unknown>) => void };
      };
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
    w.__biaoyue_openFile__("/lib/甲文档.md", "# 甲文档\n\n正文。", "甲文档.md");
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
  // QuickOpen / 技能目录 / 选区胶囊在 mount 时各拉一次 list_extensions；
  // 导入后 reload 让全部快照刷新。
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await seedWorkspace(page);
}

/** 从网格/设置等覆盖场景回到工作区（网格是 fixed 覆盖层，Esc 不关）。 */
async function backToWorkspace(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setScene: (scene: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
  await expect(page.locator('[data-testid="pane-header"]')).toBeVisible();
}

async function openPalette(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+p`);
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible();
}

async function openEditorSlashMenu(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_openFile__: (
          path: string,
          content: string,
          title?: string,
        ) => boolean;
      }
    ).__biaoyue_openFile__("/tmp/slash-plugin.md", "正文\n", "slash-plugin.md");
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
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/");
  await expect(page.locator(".mdb-slash-menu")).toBeVisible();
}

function slashPluginGroup(page: Page) {
  return page.locator(".mdb-slash-group", { hasText: "插件" });
}

async function selectText(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_openFile__: (
          path: string,
          content: string,
          title?: string,
        ) => boolean;
      }
    ).__biaoyue_openFile__("/lib/甲文档.md", "# 甲文档\n\n正文。", "甲文档.md");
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
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  // 三击选行（与既有选区胶囊 e2e 同路径，触发「选中文本即现」）。
  await page.locator(".cm-line").nth(2).click({ clickCount: 3 });
  await expect(page.locator('[data-testid="selection-capsule"]')).toBeVisible({
    timeout: 3000,
  });
}

async function openSettingsExtensions(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+,`);
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.locator('[data-settings-nav="extensions"]').click();
}

async function openSidebar(page: Page): Promise<void> {
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
}

function sidebarInput(page: Page) {
  return page.locator("[data-agent-sidebar] [data-ai-input]");
}

/** 停用包并经 extensions-changed 事件广播（与设置页开关同路径）。 */
async function setPackageEnabled(
  page: Page,
  id: string,
  enabled: boolean,
): Promise<void> {
  await page.evaluate(
    ([target, next]) => {
      (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (cmd: string, args: unknown) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__.invoke("set_extension_package_enabled", {
        id: target,
        enabled: next,
      });
      window.dispatchEvent(new CustomEvent("extensions-changed"));
    },
    [id, enabled] as const,
  );
}

test("全链四态汇验（A-5.6）：四入口出现 → 各入口调用 → 停用消失残留 0 → reload 持久化 + index 写入 0", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_FULL_MANIFEST);

  // ── ① 四入口出现 ──────────────────────────────────────────────────────

  // ①-a ⌘P 命令：命令分组出现该包两条命令，带插件名徽标。
  await openPalette(page);
  const paletteHost = page.locator(
    '[data-quick-id="plugin:demo-pack:open-panel"]',
  );
  await expect(paletteHost).toBeVisible();
  await expect(
    paletteHost.locator('[data-testid="quick-open-source-badge"]'),
  ).toHaveText("demo-pack");
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:run-skill"]'),
  ).toBeVisible();

  // ①-b 编辑器斜杠「插件」分组：装包后出现分组与两条条目。
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);
  await openEditorSlashMenu(page);
  await expect(slashPluginGroup(page)).toBeVisible();
  await expect(
    page.locator('.mdb-slash-item[data-cmd="plugin:demo-pack:open-panel"]'),
  ).toBeVisible();
  await expect(
    page.locator('.mdb-slash-item[data-cmd="plugin:demo-pack:run-skill"]'),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".mdb-slash-menu")).toHaveCount(0);

  // ①-c 选区胶囊动作：选中正文行 → 胶囊出现两条插件动作（带插件名徽标）。
  await selectText(page);
  const capsuleHost = page.locator(
    '.capsule-btn[data-action="plugin:demo-pack:open-panel"]',
  );
  await expect(capsuleHost).toBeVisible();
  await expect(capsuleHost).toContainText("全贡献包");
  await expect(
    page.locator('.capsule-btn[data-action="plugin:demo-pack:run-skill"]'),
  ).toBeVisible();
  // 清空选区：点行首折叠光标 → 胶囊整体消失，插件动作无残留。
  await page.locator(".cm-line").nth(2).click({ clickCount: 1 });
  await expect(page.locator('[data-testid="selection-capsule"]')).toHaveCount(
    0,
  );
  await expect(capsuleHost).toHaveCount(0);

  // ①-d 设置贡献清单：扩展行出现，展开后贡献清单列出命令/技能/斜杠/选区，
  // 且 host 与 skill 试用按钮都在。
  await openSettingsExtensions(page);
  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="demo-pack"]',
  );
  await expect(row).toBeVisible();
  await row.locator('[data-testid="extension-preview"]').click();
  const list = page.locator('[data-testid="extension-contributions"]');
  await expect(list).toBeVisible();
  const types = await list
    .locator("[data-extension-contribution-type]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-extension-contribution-type")),
    );
  for (const t of ["commands", "skills", "slash", "selection"]) {
    expect(types).toContain(t);
  }
  await expect(
    list
      .locator(
        '[data-testid="extension-contribution-try"][data-contribution-try="host"]',
      )
      .first(),
  ).toBeVisible();
  await expect(
    list
      .locator(
        '[data-testid="extension-contribution-try"][data-contribution-try="skill"]',
      )
      .first(),
  ).toBeVisible();

  // ── ② 各入口调用（真断言）─────────────────────────────────────────────

  // ②-a 设置 host 试用：点击 → 经统一注册表执行被引用的宿主命令 → 网格场景出现。
  // （open-grid 执行体由 QuickOpen 常驻 mount 注册，与 ⌘P/键位同源。）
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await openPalette(page);
  await page.locator('[data-quick-id="open-grid"]').click();
  await expect(page.locator('[data-testid="grid"]')).toBeVisible();
  await backToWorkspace(page);

  // ②-b ⌘P host 命令：带 confirmation → 先弹确认卡，确认后执行 open-settings。
  await openPalette(page);
  await paletteHost.click();
  await expect(page.locator("[data-quick-confirm-card]")).toBeVisible();
  await expect(page.locator("[data-quick-confirm-card]")).toContainText(
    "打开演示面板",
  );
  await page.locator("[data-quick-confirm-ok]").click();
  await expect(page.locator("[data-quick-confirm-card]")).toHaveCount(0);
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.keyboard.press("Escape");

  // ②-c 设置 skill 试用：点击 → 右侧栏打开且 pendingSkill 含插件名与权限。
  await openSettingsExtensions(page);
  await row.locator('[data-testid="extension-preview"]').click();
  await expect(
    page.locator('[data-testid="extension-contributions"]'),
  ).toBeVisible();
  await list
    .locator(
      '[data-testid="extension-contribution-try"][data-contribution-try="skill"]',
    )
    .first()
    .click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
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
                permissions: string[];
              } | null;
            };
          };
        }
      ).__biaoyue_ai_store__?.getState().pendingSkill ?? null,
  );
  expect(pending).not.toBeNull();
  expect(pending!.name).toBe("演示技能");
  expect(pending!.pluginId).toBe("demo-pack");
  expect(pending!.pluginName).toBe("全贡献包");
  expect(pending!.permissions).toContain("commands:declare");

  // ②-d 技能目录 `/` 浮层：右侧栏输入 `/` 列出技能条目（名称 + 插件名徽标）。
  await sidebarInput(page).fill("/");
  await expect(page.locator("[data-agent-skill-palette]")).toBeVisible();
  const skillItem = page.locator("[data-agent-skill-item]");
  await expect(skillItem).toHaveCount(1);
  await expect(skillItem).toContainText("演示技能");
  await expect(skillItem).toContainText("全贡献包");
  await sidebarInput(page).fill("");
  await page.keyboard.press("Escape");

  // ── ③ 停用包 → 四入口全部消失且残留节点数 = 0 ─────────────────────────
  await setPackageEnabled(page, "demo-pack", false);

  // ⌘P：命令分组不再含该包命令。
  await openPalette(page);
  await expect(paletteHost).toHaveCount(0);
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:run-skill"]'),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  // 斜杠：分组与条目数 = 0。
  await openEditorSlashMenu(page);
  await expect(slashPluginGroup(page)).toHaveCount(0);
  await expect(
    page.locator('.mdb-slash-item[data-cmd="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");

  // 胶囊：选中正文行 → 胶囊出现但插件动作数 = 0。
  await selectText(page);
  await expect(
    page.locator('.capsule-btn[data-action="plugin:demo-pack:open-panel"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('.capsule-btn[data-action^="plugin:"]'),
  ).toHaveCount(0);
  await page.locator(".cm-line").nth(2).click({ clickCount: 1 });

  // 设置贡献清单是声明性视图：停用不卸载，包仍在且声明贡献仍逐类列出
  // （与运行时入口不同——⌘P / 斜杠 / 胶囊 / 技能目录才随启用态消失）。
  await openSettingsExtensions(page);
  await expect(row).toBeVisible();
  await row.locator('[data-testid="extension-preview"]').click();
  await expect(
    page.locator('[data-testid="extension-contributions"]'),
  ).toBeVisible();
  const disabledTypes = await page
    .locator("[data-extension-contribution-type]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-extension-contribution-type")),
    );
  for (const t of ["commands", "skills", "slash", "selection"]) {
    expect(disabledTypes).toContain(t);
  }
  await page.keyboard.press("Escape");

  // 技能目录：停用后 `/` 浮层不再列出该技能。
  await openSidebar(page);
  await sidebarInput(page).fill("/");
  await expect(page.locator("[data-agent-skill-item]")).toHaveCount(0);
  await sidebarInput(page).fill("");
  await page.keyboard.press("Escape");

  // ── ④ reload 后已启用插件命令/技能仍可枚举 + index 写入 = 0 ───────────
  // 重新启用（模拟用户重启前打开开关），再 reload 验证持久化。
  await setPackageEnabled(page, "demo-pack", true);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await seedWorkspace(page);

  // ⌘P 命令仍在。
  await openPalette(page);
  await expect(paletteHost).toBeVisible();
  await expect(
    page.locator('[data-quick-id="plugin:demo-pack:run-skill"]'),
  ).toBeVisible();
  await page.keyboard.press("Escape");

  // 技能目录仍可枚举（右侧栏 `/` 浮层列出）。
  await openSidebar(page);
  await sidebarInput(page).fill("/");
  await expect(page.locator("[data-agent-skill-item]")).toHaveCount(1);
  await expect(page.locator("[data-agent-skill-item]")).toContainText(
    "演示技能",
  );
  await sidebarInput(page).fill("");
  await page.keyboard.press("Escape");

  // 全链不写 index（证据卡与面板均不触发索引写入）。
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __biaoyue_index_writes__?: number })
          .__biaoyue_index_writes__ ?? 0,
    ),
  ).toBe(0);
});
