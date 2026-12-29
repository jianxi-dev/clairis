import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { readFileSync } from "node:fs";

/**
 * 设置插件中心（plugin-invocation 2.4 / 设计 D9 / A-5.1–A-5.3）。
 *
 * ① 展开详情 → 贡献清单逐类列出实际声明、示例非空、未声明类型不出现
 * ② host 试用 → 经统一注册表执行 1 次（设置场景出现）
 * ③ skill 试用 → 右侧栏打开且 pendingSkill 非空
 * ④ 导入含贡献的包 → 摘要卡出现且列出入口；关闭后消失、无残留、不再自动弹出
 * ⑤ 卸载确认卡类别汇总覆盖全类型；取消卸载后扩展文件仍在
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

const V4_FULL_MANIFEST = {
  name: "全贡献包",
  kind: "skill",
  permissions: [
    "commands:declare",
    "slash:add",
    "selection:add",
    "menus:add",
    "toolbar:add",
    "theme:write",
    "snippets:add",
    "effect:apply",
    "asset:read",
    "content:read",
  ],
  commands: [
    {
      id: "plugin:demo-pack:open-panel",
      title: "打开演示面板",
      icon: "sparkle",
      contexts: ["always"],
      surfaces: ["palette"],
      execution: "host",
      hostCommand: "open-grid",
    },
    {
      id: "plugin:demo-pack:run-skill",
      title: "运行演示技能",
      icon: "sparkle",
      contexts: ["always"],
      surfaces: ["palette"],
      execution: "skill",
      skillName: "演示技能",
    },
  ],
  skills: [{ name: "演示技能", description: "演示用技能", triggers: ["演示"] }],
  contributes: {
    menus: [{ id: "demo-menu", group: "pane-header", label: "演示菜单" }],
    toolbar: ["format-bold"],
    theme: { "--app-accent": "#c2410c" },
    snippets: [{ id: "demo-snippet", label: "演示片段", body: "# hi" }],
    effects: [
      { id: "demo-glow", primitive: "glow", params: { color: "#c2410c" } },
    ],
    assets: [{ id: "demo-bg", path: "assets/bg.png", kind: "image" }],
    content: [{ id: "demo-riddle", type: "riddle", payload: {} }],
    slash: [
      {
        id: "plugin:demo-pack:slash-run",
        title: "斜杠演示",
        icon: "sparkle",
        keywords: ["demo"],
        contexts: ["always"],
        execution: "skill",
        skillName: "演示技能",
      },
    ],
    selection: [
      {
        id: "plugin:demo-pack:sel-open",
        title: "选区演示",
        icon: "sparkle",
        keywords: ["demo"],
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
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          setState: (patch: Record<string, unknown>) => void;
        };
      }
    ).__biaoyue_store__.setState({
      scene: "workspace",
      railState: "collapsed",
    });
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
}

async function openSettingsExtensions(page: Page): Promise<void> {
  await page.keyboard.press(`${MOD}+,`);
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await page.locator('[data-settings-nav="extensions"]').click();
}

test("展开详情：贡献清单逐类列出实际声明、示例非空、未声明类型不出现", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_FULL_MANIFEST);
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
  for (const t of [
    "commands",
    "skills",
    "menus",
    "toolbar",
    "theme",
    "snippets",
    "effects",
    "assets",
    "content",
    "slash",
    "selection",
  ]) {
    expect(types).toContain(t);
  }
  // 每条调用示例非空
  const examples = await list
    .locator("[data-extension-example]")
    .evaluateAll((els) =>
      els.map((el) => (el.getAttribute("data-extension-example") ?? "").trim()),
    );
  expect(examples.length).toBeGreaterThan(0);
  for (const text of examples) expect(text.length).toBeGreaterThan(0);
  // 每条贡献有行属性；调用示例取真实名称而非 id
  expect(
    await list.locator("[data-extension-contribution]").count(),
  ).toBeGreaterThan(0);
  const text = (await list.textContent()) ?? "";
  expect(text).toContain("⌘P 搜索「打开演示面板」");
  expect(text).toContain("编辑器输入 /斜杠演示");
  expect(text).toContain("选中文本后点胶囊「选区演示」");
});

test("展开详情：未声明类型不出现在清单中", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "slim-pack", {
    name: "精简包",
    kind: "skill",
    permissions: ["menus:add"],
    contributes: { menus: [{ id: "slim-menu", label: "精简菜单" }] },
  });
  await openSettingsExtensions(page);

  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="slim-pack"]',
  );
  await row.locator('[data-testid="extension-preview"]').click();
  const list = page.locator('[data-testid="extension-contributions"]');
  await expect(list).toBeVisible();
  const types = await list
    .locator("[data-extension-contribution-type]")
    .evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-extension-contribution-type")),
    );
  expect(types).toEqual(["menus"]);
  expect(
    await list
      .locator("[data-extension-contribution]")
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-extension-contribution")),
      ),
  ).toEqual(["精简菜单"]);
});

test("host 试用：先关设置（解除覆盖层遮挡）再经统一注册表执行 1 次", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_FULL_MANIFEST);
  await openSettingsExtensions(page);
  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="demo-pack"]',
  );
  await row.locator('[data-testid="extension-preview"]').click();

  const hostTry = page.locator(
    '[data-testid="extension-contribution-try"][data-contribution-try="host"]',
  );
  await expect(hostTry.first()).toBeVisible();
  await hostTry.first().click();
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  // open-grid 的执行体由 QuickOpen 常驻 mount 注册（与 ⌘P/键位同源）。
  await expect(page.locator('[data-testid="grid"]')).toBeVisible();
});

test("skill 试用：先关设置 → 右侧栏打开且 pendingSkill 非空", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_FULL_MANIFEST);
  await openSettingsExtensions(page);
  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="demo-pack"]',
  );
  await row.locator('[data-testid="extension-preview"]').click();

  const skillTry = page.locator(
    '[data-testid="extension-contribution-try"][data-contribution-try="skill"]',
  );
  await expect(skillTry.first()).toBeVisible();
  await skillTry.first().click();

  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  const pending = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_ai_store__?: {
            getState: () => {
              pendingSkill: { name: string; pluginId: string } | null;
            };
          };
        }
      ).__biaoyue_ai_store__?.getState().pendingSkill ?? null,
  );
  expect(pending).not.toBeNull();
  expect(pending!.pluginId).toBe("demo-pack");
  expect(pending!.name).toBe("演示技能");
});

test("skill 试用（命令槽）：commands 组 skill 条目渲染试用并打开右侧栏", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_FULL_MANIFEST);
  await openSettingsExtensions(page);
  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="demo-pack"]',
  );
  await row.locator('[data-testid="extension-preview"]').click();

  const commandsGroup = page.locator(
    '[data-extension-contribution-type="commands"]',
  );
  await expect(commandsGroup).toBeVisible();
  const commandsSkillTry = commandsGroup.locator(
    '[data-testid="extension-contribution-try"][data-contribution-try="skill"]',
  );
  // S-1：命令槽 skill 型条目必须渲染试用（此前真实后端无 skillName 投影，永不出现）。
  await expect(commandsSkillTry).toHaveCount(1);
  await commandsSkillTry.click();

  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  const pending = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_ai_store__?: {
            getState: () => {
              pendingSkill: { name: string; pluginId: string } | null;
            };
          };
        }
      ).__biaoyue_ai_store__?.getState().pendingSkill ?? null,
  );
  expect(pending).not.toBeNull();
  expect(pending!.pluginId).toBe("demo-pack");
  expect(pending!.name).toBe("演示技能");
});

test("导入含贡献的包：摘要卡出现并列出入口；关闭后消失、无残留、不再自动弹出", async ({
  page,
}) => {
  await boot(page);
  await openSettingsExtensions(page);

  // 通过 UI 导入（pick 返回注入路径）。
  await page.evaluate((meta) => {
    (
      window as unknown as {
        __biaoyue_next_extension_source__?: string;
        __biaoyue_extension_manifests__?: Record<string, unknown>;
      }
    ).__biaoyue_next_extension_source__ = "/tmp/extensions-import/demo-pack";
    (
      window as unknown as {
        __biaoyue_extension_manifests__?: Record<string, unknown>;
      }
    ).__biaoyue_extension_manifests__ = { "demo-pack": meta };
  }, V4_FULL_MANIFEST);
  await page.locator('[data-testid="extensions-import-folder"]').click();

  const card = page.locator('[data-testid="extension-entry-summary"]');
  await expect(card).toBeVisible();
  await expect(card).toContainText("全贡献包");
  await expect(card).toContainText("命令");
  await expect(card).toContainText("斜杠");
  await expect(
    card.locator('[data-extension-summary-type="commands"]'),
  ).toHaveCount(1);
  await expect(
    card.locator('[data-extension-summary-type="slash"]'),
  ).toHaveCount(1);
  // 入口摘要卡标注可试用入口（commands 含 host/skill 试用）
  await expect(
    card.locator('[data-extension-summary-type="commands"]'),
  ).toHaveAttribute("data-extension-summary-tryable", "true");
  await expect(
    card.locator('[data-extension-summary-type="menus"]'),
  ).toHaveAttribute("data-extension-summary-tryable", "false");

  await page.locator('[data-testid="extension-summary-close"]').click();
  await expect(
    page.locator('[data-testid="extension-entry-summary"]'),
  ).toHaveCount(0);
  // 无残留横幅：notice 不因导入成功而出现
  await expect(page.locator('[data-testid="extension-notice"]')).toHaveCount(0);

  // 关闭后不再自动弹出：刷新并重进设置扩展区仍无摘要卡
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSettingsExtensions(page);
  await expect(
    page.locator('[data-testid="extension-entry-summary"]'),
  ).toHaveCount(0);
  await expect(page.locator('[data-testid="extension-notice"]')).toHaveCount(0);
});

test("卸载确认卡类别汇总覆盖全类型；取消卸载后扩展文件仍在", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_FULL_MANIFEST);
  await openSettingsExtensions(page);

  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="demo-pack"]',
  );
  await row.locator('[data-testid="extension-remove"]').click();
  const summary = page.locator('[data-testid="extension-remove-summary"]');
  await expect(summary).toBeVisible();
  const text = await summary.textContent();
  for (const label of [
    "命令",
    "技能",
    "菜单",
    "工具条",
    "主题",
    "片段",
    "效果",
    "素材",
    "内容",
    "斜杠",
    "选区",
  ]) {
    expect(text).toContain(label);
  }

  await page.locator('[data-testid="extension-remove-confirm-cancel"]').click();
  await expect(
    page.locator('[data-testid="extension-remove-confirm"]'),
  ).toHaveCount(0);
  // 取消不删除：list_extension_packages 仍含该包
  const still = await page.evaluate(() =>
    (
      window as unknown as {
        __biaoyue_extension_packages__: { id: string }[];
      }
    ).__biaoyue_extension_packages__.some((p) => p.id === "demo-pack"),
  );
  expect(still).toBe(true);
});
