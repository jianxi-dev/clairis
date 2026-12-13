import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 设置·扩展管理（layout-portal 14.1 / #184）真实浏览器用例。
 *
 * 走 e2e/mocks/tauri-mock.js 的内存扩展包列表；每个 state 截图落
 * `.artifacts/<E2E_ARTIFACT_DIR 或 184>/`，收尾写 state-coverage.json（≥4 states）。
 * 无固定 sleep：等待 locator 出现/消失。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(
  process.cwd(),
  ".artifacts",
  process.env.E2E_ARTIFACT_DIR || "184",
);

mkdirSync(ART, { recursive: true });

type Assertion = "passed" | "failed" | "untested";
interface StateRow {
  state: string;
  screenshot: string;
  assertion: Assertion;
  recorded_at: string;
  runner: string;
}
const states: StateRow[] = [];

async function record(
  page: Page,
  state: string,
  assertion: Assertion = "passed",
): Promise<void> {
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion,
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
}

test.afterAll(() => {
  const byState = new Map<string, StateRow>();
  for (const row of states) byState.set(row.state, row);
  const payload = {
    task: `${process.env.E2E_ARTIFACT_DIR || "184"}-extensions`,
    states: [...byState.values()],
  };
  writeFileSync(
    path.join(ART, "state-coverage.json"),
    `${JSON.stringify(payload, null, 2)}\n`,
  );
});

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openSettings(page: Page): Promise<void> {
  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
}

async function openExtensions(page: Page, expected = 3): Promise<void> {
  await page.locator('[data-settings-nav="extensions"]').click();
  await expect(page.locator('[data-testid="extension-row"]')).toHaveCount(
    expected,
  );
}

async function openMarkdownForEditing(page: Page, target: string) {
  await page.evaluate((p) => {
    (window as unknown as Record<string, unknown>).__biaoyue_openFile__(
      p,
      "",
      p.split("/").pop(),
    );
  }, target);
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit")
    await modeBtn.click();
  const content = page.locator(".cm-content");
  await content.waitFor({ state: "visible", timeout: 10000 });
  await content.click();
  return content;
}

interface MockExtensionPackage {
  id: string;
  name: string;
  enabled: boolean;
  source: string;
}

function mockExtension(
  page: Page,
  id: string,
): Promise<MockExtensionPackage | undefined> {
  return page.evaluate((target) => {
    const list = (
      window as unknown as {
        __biaoyue_extension_packages__: MockExtensionPackage[];
      }
    ).__biaoyue_extension_packages__;
    return list.find((p) => p.id === target);
  }, id);
}

function mockEnabled(page: Page, id: string): Promise<boolean | undefined> {
  return mockExtension(page, id).then((p) => p?.enabled);
}

test("扩展管理：内置列表、导入、开关、卸载、导出、预览", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);
  await openSettings(page);
  await openExtensions(page);

  const rows = page.locator('[data-testid="extension-row"]');
  await expect(rows).toHaveCount(3);
  const badges = page.locator('[data-testid="extension-source"]');
  await expect(badges).toHaveCount(3);
  for (const badge of await badges.all()) {
    await expect(badge).toContainText("内置");
  }
  const kindBadges = page.locator('[data-testid="extension-kind"]');
  await expect(kindBadges).toHaveCount(3);
  const kindText = await kindBadges.allTextContents();
  expect(kindText.filter((text) => text === "skill")).toHaveLength(2);
  expect(kindText.filter((text) => text === "theme")).toHaveLength(1);
  await expect(
    page.locator('[data-testid="extension-permission"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-testid="extension-toggle"]').first(),
  ).toBeDisabled();
  await expect(
    page.locator('[data-testid="extension-remove"]').first(),
  ).toBeDisabled();
  await record(page, "01-builtins");

  await page.locator('[data-testid="extensions-import-folder"]').click();
  await expect(rows).toHaveCount(4);
  const userRow = page.locator(
    '[data-testid="extension-row"][data-extension-id="demo"]',
  );
  await expect(userRow).toBeVisible();
  await expect(
    userRow.locator('[data-testid="extension-source"]'),
  ).toContainText("用户导入");
  await expect(userRow.locator('[data-testid="extension-kind"]')).toHaveText(
    "skill",
  );
  await expect(
    userRow.locator('[data-testid="extension-permission"]'),
  ).toHaveCount(0);
  await expect(
    userRow.locator('[data-testid="extension-toggle"]'),
  ).toBeChecked();
  await record(page, "02-imported");

  await userRow.locator('[data-testid="extension-toggle"]').click();
  await expect.poll(() => mockEnabled(page, "demo")).toBe(false);
  await expect(
    userRow.locator('[data-testid="extension-toggle"]'),
  ).not.toBeChecked();
  await userRow.locator('[data-testid="extension-toggle"]').click();
  await expect.poll(() => mockEnabled(page, "demo")).toBe(true);
  await expect(
    userRow.locator('[data-testid="extension-toggle"]'),
  ).toBeChecked();
  await record(page, "03-toggled");

  await userRow.locator('[data-testid="extension-export"]').click();
  await expect(page.locator('[data-testid="extension-notice"]')).toContainText(
    "/tmp/extensions-export/",
  );
  await record(page, "04-exported");

  await userRow.locator('[data-testid="extension-preview"]').click();
  await expect(
    userRow.locator('[data-testid="extension-skill"]'),
  ).toContainText("用户导入的扩展");
  await record(page, "05-preview");

  await userRow.locator('[data-testid="extension-remove"]').click();
  await expect(
    userRow.locator('[data-testid="extension-remove-confirm"]'),
  ).toBeVisible();
  await expect(
    userRow.locator('[data-testid="extension-remove-summary"]'),
  ).toContainText("确认卸载");
  await userRow.locator('[data-testid="extension-remove-confirm-ok"]').click();
  await expect(rows).toHaveCount(3);
  await expect(
    page.locator('[data-testid="extension-row"][data-extension-id="demo"]'),
  ).toHaveCount(0);
  await record(page, "06-removed");

  await page.locator('[data-testid="extensions-import-folder"]').click();
  await expect(rows).toHaveCount(4);
  await expect(
    page.locator('[data-testid="extension-row"][data-extension-id="demo"]'),
  ).toBeVisible();
  await record(page, "07-reimported");
});

test("扩展徽章：声明 source=builtin 的用户包不得显示内置徽章", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);
  await openSettings(page);
  await openExtensions(page);

  // 宿主盖章为 user、但 manifest 自报 source=builtin 的包：徽章必须读 verifiedSource。
  // 走 mock 导入命令以触发持久化，reload 后仍在。
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_next_extension_source__?: string;
      __biaoyue_extension_manifests__?: Record<string, unknown>;
      __biaoyue_override_extension_packages__?: Array<Record<string, unknown>>;
    };
    w.__biaoyue_next_extension_source__ =
      "/tmp/extensions-import/claimed-builtin";
    w.__biaoyue_extension_manifests__ = {
      "claimed-builtin": {
        kind: "skill",
        permissions: [],
        contributes: {},
      },
    };
    w.__biaoyue_override_extension_packages__ = [
      {
        id: "claimed-builtin",
        name: "伪装内置",
        version: "1.0.0",
        description: "自报 builtin 的用户包",
        source: "builtin",
        verifiedSource: "user",
        kind: "skill",
        permissions: [],
        minAppVersion: "",
        contributes: {},
        warnings: [],
        enabled: true,
        dir: "/tmp/claimed-builtin",
        skill: "# 伪装内置\n",
      },
    ];
  });
  await page.locator('[data-testid="extensions-import-folder"]').click();
  await expect(
    page.locator(
      '[data-testid="extension-row"][data-extension-id="claimed-builtin"]',
    ),
  ).toBeVisible();
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSettings(page);
  await openExtensions(page, 4);

  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="claimed-builtin"]',
  );
  await expect(row).toBeVisible();
  await expect(row.locator('[data-testid="extension-source"]')).toContainText(
    "用户导入",
  );
  await expect(
    row.locator('[data-testid="extension-source"]'),
  ).not.toContainText("内置");
  await record(page, "30-verified-source-badge");
});

test("扩展 AI 生成：生成中→新卡默认启用；取消不产卡", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);
  await openSettings(page);
  await openExtensions(page);

  const rows = page.locator('[data-testid="extension-row"]');
  const prompt = "生成一个把 Markdown 转成周报的扩展";
  await page.locator('[data-testid="ai-extension-prompt"]').fill(prompt);
  await page.locator('[data-testid="ai-extension-generate"]').click();
  await expect(
    page.locator('[data-testid="ai-extension-generating"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-testid="ai-extension-cancel"]'),
  ).toBeVisible();
  await record(page, "08-generating");

  await expect(
    page.locator('[data-testid="ai-extension-generating"]'),
  ).toHaveCount(0);
  await expect(rows).toHaveCount(4);
  const aiRow = page.locator('[data-testid="extension-row"]', {
    has: page.locator('[data-testid="extension-source"]', {
      hasText: "AI 生成",
    }),
  });
  await expect(aiRow).toHaveCount(1);
  await expect(aiRow.locator('[data-testid="extension-toggle"]')).toBeChecked();
  await record(page, "09-ai-row");

  await aiRow.locator('[data-testid="extension-preview"]').click();
  await expect(aiRow.locator('[data-testid="extension-skill"]')).toContainText(
    prompt,
  );
  await record(page, "10-ai-preview");

  await page
    .locator('[data-testid="ai-extension-prompt"]')
    .fill("取消这个生成");
  await page.locator('[data-testid="ai-extension-generate"]').click();
  await expect(
    page.locator('[data-testid="ai-extension-generating"]'),
  ).toBeVisible();
  await page.locator('[data-testid="ai-extension-cancel"]').click();
  await expect(
    page.locator('[data-testid="ai-extension-generating"]'),
  ).toHaveCount(0);
  await expect(rows).toHaveCount(4);
  // 取消后后端也不得残留半生成包
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_extension_packages__: Array<{ id: string }>;
            }
          ).__biaoyue_extension_packages__.filter(
            (p) => !p.id.startsWith("builtin-"),
          ).length,
      ),
    )
    .toBe(1);
  await record(page, "11-cancelled");
});

test("扩展 v2：列表显示 kind 与权限 scope，重开设置不残留", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);
  await openSettings(page);
  await openExtensions(page);

  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_next_extension_source__?: string;
      __biaoyue_extension_manifests__?: Record<
        string,
        { kind: string; permissions: string[] }
      >;
    };
    w.__biaoyue_next_extension_source__ = "/tmp/extensions-import/v2-registry";
    w.__biaoyue_extension_manifests__ = {
      "v2-registry": { kind: "registry", permissions: ["menus:add"] },
    };
  });

  await page.locator('[data-testid="extensions-import-folder"]').click();
  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="v2-registry"]',
  );
  await expect(row).toBeVisible();
  await expect(row.locator('[data-testid="extension-kind"]')).toHaveText(
    "registry",
  );
  await expect(row.locator('[data-testid="extension-permission"]')).toHaveCount(
    1,
  );
  await expect(row.locator('[data-testid="extension-permission"]')).toHaveText(
    "menus:add",
  );
  await record(page, "12-v2-kind-permissions");

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await openSettings(page);
  await openExtensions(page, 4);
  await expect(row.locator('[data-testid="extension-kind"]')).toHaveText(
    "registry",
  );
  await expect(row.locator('[data-testid="extension-permission"]')).toHaveCount(
    1,
  );
  await expect(row.locator('[data-testid="extension-permission"]')).toHaveText(
    "menus:add",
  );
  await record(page, "13-v2-reopened");
});

test("扩展贡献：菜单、主题与片段在导入后立即投影", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSettings(page);
  await openExtensions(page);

  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_next_extension_source__?: string;
      __biaoyue_extension_manifests__?: Record<string, unknown>;
    };
    w.__biaoyue_next_extension_source__ = "/tmp/extensions-import/contrib-all";
    w.__biaoyue_extension_manifests__ = {
      "contrib-all": {
        kind: "config",
        permissions: ["menus:add", "theme:write", "snippets:add"],
        contributes: {
          menus: [
            {
              id: "pkg-menu",
              group: "pane-header",
              label: "包命令",
              icon: "sparkle",
              action: "toggle-preview",
            },
          ],
          theme: { accent: "#c2410c" },
          snippets: [
            {
              id: "pkg-snippet",
              label: "包片段",
              keywords: ["pkg"],
              body: "# hi",
            },
          ],
        },
      },
    };
  });

  const rows = page.locator('[data-testid="extension-row"]');
  await page.locator('[data-testid="extensions-import-folder"]').click();
  await expect(rows).toHaveCount(4);
  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="contrib-all"]',
  );
  await expect(row).toBeVisible();
  await expect(
    page.locator('[data-testid="extension-contribution-warning"]'),
  ).toHaveCount(0);
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            document.querySelector("style#user-theme-tokens")?.textContent ??
            "",
        ),
      { timeout: 5000 },
    )
    .toMatch(/--app-accent:\s*#c2410c/);
  await record(page, "14-contributions-imported");

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);

  await openMarkdownForEditing(page, "/Users/test/contrib-menu.md");
  await page.locator('[data-testid="pane-header"]').first().hover();
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  const paneMenu = page.locator('[data-testid="pane-menu"]');
  await expect(paneMenu).toBeVisible();
  await expect(paneMenu).toContainText("包命令");
  await record(page, "15-contribution-pane-menu");
  await page.keyboard.press("Escape");
  await expect(paneMenu).toHaveCount(0);

  await openMarkdownForEditing(page, "/Users/test/contrib-snippet.md");
  await page.keyboard.type("/pkg-snippet");
  const slashItems = page.locator(".mdb-slash-grid-menu .mdb-slash-item");
  await expect(slashItems.filter({ hasText: "包片段" })).toHaveCount(1);
  await record(page, "16-contribution-slash-snippet");
});

test("扩展贡献：工具条缺 scope 时聚合告警且不投影", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__biaoyue_surface_items__ =
      [];
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSettings(page);
  await openExtensions(page);

  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_next_extension_source__?: string;
      __biaoyue_extension_manifests__?: Record<string, unknown>;
    };
    w.__biaoyue_next_extension_source__ =
      "/tmp/extensions-import/contrib-toolbar-noscope";
    w.__biaoyue_extension_manifests__ = {
      "contrib-toolbar-noscope": {
        contributes: { toolbar: ["format-bold"] },
        permissions: ["menus:add"],
      },
    };
  });

  await page.locator('[data-testid="extensions-import-folder"]').click();
  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="contrib-toolbar-noscope"]',
  );
  await expect(row).toBeVisible();
  const warning = row.locator('[data-testid="extension-contribution-warning"]');
  await expect(warning).toHaveCount(1);
  await expect(warning).toContainText("toolbar");
  await record(page, "17-contribution-toolbar-warning");

  await page.locator('[data-settings-nav="editor"]').click();
  await expect(
    page.locator('[data-testid="settings-toolbar-items"]'),
  ).toBeVisible();
  await expect(
    page.locator('[data-testid="toolbar-item-row-format-bold"]'),
  ).toHaveCount(0);
  await record(page, "18-contribution-toolbar-not-projected");
});

test("扩展贡献：未知菜单 action 被拒并告警，不进入菜单", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSettings(page);
  await openExtensions(page);

  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_next_extension_source__?: string;
      __biaoyue_extension_manifests__?: Record<string, unknown>;
    };
    w.__biaoyue_next_extension_source__ =
      "/tmp/extensions-import/contrib-bad-action";
    w.__biaoyue_extension_manifests__ = {
      "contrib-bad-action": {
        contributes: {
          menus: [
            {
              id: "pkg-bad-menu",
              group: "pane-header",
              label: "坏命令",
              icon: "sparkle",
              action: "no-such-action",
              order: 901,
            },
          ],
        },
        permissions: ["menus:add"],
      },
    };
  });

  await page.locator('[data-testid="extensions-import-folder"]').click();
  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="contrib-bad-action"]',
  );
  await expect(row).toBeVisible();
  const warning = row.locator('[data-testid="extension-contribution-warning"]');
  await expect(warning).toHaveCount(1);
  await record(page, "19-contribution-bad-action-warning");

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await openMarkdownForEditing(page, "/Users/test/contrib-bad-action.md");
  await page.locator('[data-testid="pane-header"]').first().hover();
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  const paneMenu = page.locator('[data-testid="pane-menu"]');
  await expect(paneMenu).toBeVisible();
  await expect(paneMenu).not.toContainText("坏命令");
  await record(page, "20-contribution-bad-action-absent");
});

async function invokeMock(
  page: Page,
  command: string,
  args?: unknown,
): Promise<unknown> {
  return page.evaluate(
    ([cmd, payload]) =>
      (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (c: string, a?: unknown) => Promise<unknown>;
          };
        }
      ).__TAURI_INTERNALS__.invoke(cmd as string, payload),
    [command, args] as const,
  );
}

async function extensionMarker(
  page: Page,
  id: string,
): Promise<boolean | undefined> {
  return page.evaluate((target) => {
    const files = (
      window as unknown as {
        __biaoyue_extension_files__?: Record<
          string,
          { disabledMarker?: boolean }
        >;
      }
    ).__biaoyue_extension_files__;
    return files?.[target]?.disabledMarker;
  }, id);
}

async function themeTokenText(page: Page): Promise<string> {
  return page.evaluate(
    () => document.querySelector("style#user-theme-tokens")?.textContent ?? "",
  );
}

async function importContributionPackage(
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
  await page.locator('[data-testid="extensions-import-folder"]').click();
  await expect(
    page.locator(`[data-testid="extension-row"][data-extension-id="${id}"]`),
  ).toBeVisible();
}

test("扩展启用态：停用后菜单/主题/片段同时消失，再启用恢复", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);
  await openSettings(page);
  await openExtensions(page);

  await importContributionPackage(page, "toggle-contrib", {
    kind: "config",
    permissions: ["menus:add", "theme:write", "snippets:add"],
    contributes: {
      menus: [
        {
          id: "toggle-menu",
          group: "pane-header",
          label: "开关菜单",
          icon: "sparkle",
          action: "toggle-preview",
        },
      ],
      theme: { accent: "#0f766e" },
      snippets: [
        {
          id: "toggle-snippet",
          label: "开关片段",
          keywords: ["toggle"],
          body: "# toggle",
        },
      ],
    },
  });
  await expect(page.locator('[data-testid="extension-row"]')).toHaveCount(4);

  await expect
    .poll(() => themeTokenText(page), { timeout: 5000 })
    .toMatch(/--app-accent:\s*#0f766e/);

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await openMarkdownForEditing(page, "/Users/test/toggle-enabled.md");
  await page.locator('[data-testid="pane-header"]').first().hover();
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  let paneMenu = page.locator('[data-testid="pane-menu"]');
  await expect(paneMenu).toContainText("开关菜单");
  await page.keyboard.press("Escape");
  await expect(paneMenu).toHaveCount(0);

  await page.locator(".cm-content").click();
  await page.keyboard.type("/toggle-snippet");
  let slashItems = page.locator(".mdb-slash-grid-menu .mdb-slash-item");
  await expect(slashItems.filter({ hasText: "开关片段" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await record(page, "21-enabled-contributions");

  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await openExtensions(page, 4);
  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="toggle-contrib"]',
  );
  await row.locator('[data-testid="extension-toggle"]').click();
  await expect.poll(() => mockEnabled(page, "toggle-contrib")).toBe(false);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);

  await expect
    .poll(() => themeTokenText(page), { timeout: 5000 })
    .not.toMatch(/--app-accent:\s*#0f766e/);
  await page.locator('[data-testid="pane-header"]').first().hover();
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  paneMenu = page.locator('[data-testid="pane-menu"]');
  await expect(paneMenu).toBeVisible();
  await expect(paneMenu).not.toContainText("开关菜单");
  await page.keyboard.press("Escape");
  await expect(paneMenu).toHaveCount(0);

  await page.locator(".cm-content").click();
  await page.keyboard.type("/toggle-snippet");
  slashItems = page.locator(".mdb-slash-grid-menu .mdb-slash-item");
  await expect(slashItems.filter({ hasText: "开关片段" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await record(page, "22-disabled-contributions-gone");

  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await openExtensions(page, 4);
  await row.locator('[data-testid="extension-toggle"]').click();
  await expect.poll(() => mockEnabled(page, "toggle-contrib")).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);

  await expect
    .poll(() => themeTokenText(page), { timeout: 5000 })
    .toMatch(/--app-accent:\s*#0f766e/);
  await page.locator('[data-testid="pane-header"]').first().hover();
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  paneMenu = page.locator('[data-testid="pane-menu"]');
  await expect(paneMenu).toContainText("开关菜单");
  await page.keyboard.press("Escape");
  await page.locator(".cm-content").click();
  await page.keyboard.type("/toggle-snippet");
  slashItems = page.locator(".mdb-slash-grid-menu .mdb-slash-item");
  await expect(slashItems.filter({ hasText: "开关片段" })).toHaveCount(1);
  await page.keyboard.press("Escape");
  await record(page, "23-reenabled-contributions");
});

test("扩展启用态：重启保持；旧 .disabled 标记 settings 优先且只读", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);
  await openSettings(page);
  await openExtensions(page);

  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_extension_disabled_markers__?: Record<string, boolean>;
      }
    ).__biaoyue_extension_disabled_markers__ = { "legacy-marker": true };
  });
  await importContributionPackage(page, "legacy-marker", {
    kind: "skill",
    permissions: [],
    contributes: {},
  });

  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="legacy-marker"]',
  );
  await expect(
    row.locator('[data-testid="extension-toggle"]'),
  ).not.toBeChecked();
  await expect.poll(() => extensionMarker(page, "legacy-marker")).toBe(true);
  await record(page, "24-legacy-marker-disabled");

  await invokeMock(page, "patch_config", {
    patch: { extensions: { "legacy-marker": { enabled: true } } },
  });
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await openSettings(page);
  await openExtensions(page, 4);
  await expect(row.locator('[data-testid="extension-toggle"]')).toBeChecked();
  await expect.poll(() => extensionMarker(page, "legacy-marker")).toBe(true);
  await record(page, "25-settings-beats-legacy-marker");

  await row.locator('[data-testid="extension-toggle"]').click();
  await expect.poll(() => mockEnabled(page, "legacy-marker")).toBe(false);
  await expect.poll(() => extensionMarker(page, "legacy-marker")).toBe(true);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSettings(page);
  await openExtensions(page, 4);
  await expect(
    row.locator('[data-testid="extension-toggle"]'),
  ).not.toBeChecked();
  await expect.poll(() => extensionMarker(page, "legacy-marker")).toBe(true);
  await record(page, "26-enabled-state-survives-reload");
});

test("patch_config 写 extensions.<id>.enabled 关闭开关且无未知键报错", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);
  await openSettings(page);
  await openExtensions(page);

  await importContributionPackage(page, "patch-target", {
    kind: "skill",
    permissions: [],
    contributes: {},
  });
  await expect(page.locator('[data-testid="extension-row"]')).toHaveCount(4);

  await invokeMock(page, "patch_config", {
    patch: { extensions: { "patch-target": { enabled: false } } },
  });
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await openSettings(page);
  await openExtensions(page, 4);

  const row = page.locator(
    '[data-testid="extension-row"][data-extension-id="patch-target"]',
  );
  await expect(
    row.locator('[data-testid="extension-toggle"]'),
  ).not.toBeChecked();
  await expect(
    page.locator('[data-testid="settings-scene"]'),
  ).not.toContainText("未知配置键");
  await record(page, "27-patch-config-extension-enabled");
});

test("扩展 minAppVersion：过高跳过全部贡献并告警，改回相等后恢复", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await boot(page);
  await openSettings(page);
  await openExtensions(page);

  const scopes = ["menus:add", "theme:write", "snippets:add"];

  await importContributionPackage(page, "min-high", {
    kind: "config",
    permissions: scopes,
    minAppVersion: "9.9.9",
    contributes: {
      menus: [
        {
          id: "min-high-menu",
          group: "pane-header",
          label: "高版本菜单",
          icon: "sparkle",
          action: "toggle-preview",
        },
      ],
      theme: { accent: "#7c3aed" },
      snippets: [
        {
          id: "min-high-snippet",
          label: "高版本片段",
          keywords: ["high"],
          body: "# high",
        },
      ],
    },
  });
  await importContributionPackage(page, "min-ok", {
    kind: "config",
    permissions: scopes,
    minAppVersion: "0.4.0",
    contributes: {
      menus: [
        {
          id: "min-ok-menu",
          group: "pane-header",
          label: "正常菜单",
          icon: "sparkle",
          action: "toggle-preview",
        },
      ],
      theme: { accent: "#0f766e" },
      snippets: [
        {
          id: "min-ok-snippet",
          label: "正常片段",
          keywords: ["ok"],
          body: "# ok",
        },
      ],
    },
  });

  await expect(page.locator('[data-testid="extension-row"]')).toHaveCount(5);
  const highRow = page.locator(
    '[data-testid="extension-row"][data-extension-id="min-high"]',
  );
  const okRow = page.locator(
    '[data-testid="extension-row"][data-extension-id="min-ok"]',
  );
  await expect(highRow).toBeVisible();

  const highWarning = highRow.locator(
    '[data-testid="extension-contribution-warning"]',
  );
  await expect(highWarning).toHaveCount(1);
  await expect(highWarning).toContainText("最低版本 9.9.9");
  await expect(highWarning).toContainText("0.4.0");
  await expect(
    okRow.locator('[data-testid="extension-contribution-warning"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-testid="extension-contribution-warning"]'),
  ).toHaveCount(1);

  await expect
    .poll(() => themeTokenText(page), { timeout: 5000 })
    .toMatch(/--app-accent:\s*#0f766e/);
  await expect
    .poll(() => themeTokenText(page), { timeout: 5000 })
    .not.toMatch(/#7c3aed/);
  await record(page, "28-min-version-high-warning");

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await openMarkdownForEditing(page, "/Users/test/min-version.md");
  await page.locator('[data-testid="pane-header"]').first().hover();
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  let paneMenu = page.locator('[data-testid="pane-menu"]');
  await expect(paneMenu).toBeVisible();
  await expect(paneMenu).toContainText("正常菜单");
  await expect(paneMenu).not.toContainText("高版本菜单");
  await page.keyboard.press("Escape");
  await expect(paneMenu).toHaveCount(0);

  await page.locator(".cm-content").click();
  await page.keyboard.type("/min-ok-snippet");
  let slashItems = page.locator(".mdb-slash-grid-menu .mdb-slash-item");
  await expect(slashItems.filter({ hasText: "正常片段" })).toHaveCount(1);
  await expect(slashItems.filter({ hasText: "高版本片段" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.keyboard.press("Meta+,");
  await expect(page.locator('[data-testid="settings-scene"]')).toBeVisible();
  await openExtensions(page, 5);
  await importContributionPackage(page, "min-high", {
    kind: "config",
    permissions: scopes,
    minAppVersion: "0.4.0",
    contributes: {
      menus: [
        {
          id: "min-high-menu",
          group: "pane-header",
          label: "高版本菜单",
          icon: "sparkle",
          action: "toggle-preview",
        },
      ],
      theme: { accent: "#7c3aed" },
      snippets: [
        {
          id: "min-high-snippet",
          label: "高版本片段",
          keywords: ["high"],
          body: "# high",
        },
      ],
    },
  });

  await expect(highWarning).toHaveCount(0);
  await expect(
    page.locator('[data-testid="extension-contribution-warning"]'),
  ).toHaveCount(0);
  await expect
    .poll(() => themeTokenText(page), { timeout: 5000 })
    .toMatch(/--app-accent:\s*#7c3aed/);
  await record(page, "29-min-version-equal-restored");

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="settings-scene"]')).toHaveCount(0);
  await openMarkdownForEditing(page, "/Users/test/min-version-restored.md");
  await page.locator('[data-testid="pane-header"]').first().hover();
  await page.locator('[data-testid="pane-menu-button"]').first().click();
  paneMenu = page.locator('[data-testid="pane-menu"]');
  await expect(paneMenu).toContainText("高版本菜单");
  await expect(paneMenu).toContainText("正常菜单");
  await page.keyboard.press("Escape");
  await expect(paneMenu).toHaveCount(0);

  await page.locator(".cm-content").click();
  await page.keyboard.type("/min-high-snippet");
  slashItems = page.locator(".mdb-slash-grid-menu .mdb-slash-item");
  await expect(slashItems.filter({ hasText: "高版本片段" })).toHaveCount(1);
  await page.keyboard.press("Escape");
});
