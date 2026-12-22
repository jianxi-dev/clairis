import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { readFileSync } from "node:fs";

/**
 * Agent 技能目录（plugin-invocation 2.2 / 设计 D8 / A-4.1–A-4.5）。
 *
 * ① `/` 浮层四态：无技能节点数 0 / 有技能列出 / Esc 关闭输入不变+残留 0 / 选择进入回合
 * ② 技能回合 data-agent-skill-* 标注含插件名与权限
 * ③ 改文档只出 Pending Suggestion（接受前源文件不变）
 * ④ 显式触发上下文全文出现 1 次（mock 回显 system context）
 * ⑤ 斜杠 skill 条目触发进入技能回合
 */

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

const V4_SKILL_MANIFEST = {
  kind: "skill",
  permissions: ["commands:declare", "doc:write"],
  skills: [
    {
      name: "演示技能",
      description: "用于演示技能目录",
      triggers: ["演示", "demo"],
    },
  ],
};

const V4_SKILL_SLASH_MANIFEST = {
  name: "演示包",
  kind: "skill",
  permissions: ["slash:add", "commands:declare"],
  contributes: {
    slash: [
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
  skills: [
    {
      name: "运行演示技能",
      description: "斜杠入口演示技能",
      triggers: ["演示"],
    },
  ],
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
    w.__biaoyue_openFile__("/lib/甲文档.md", "# 甲文档\n\n正文。", "甲文档.md");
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

async function openSidebar(page: Page): Promise<void> {
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
}

function sidebarInput(page: Page) {
  return page.locator("[data-agent-sidebar] [data-ai-input]");
}

test("无已启用技能时输入 `/` 不出现浮层（节点数 = 0）", async ({ page }) => {
  await boot(page);
  await openSidebar(page);
  await sidebarInput(page).fill("/");
  await expect(page.locator("[data-agent-skill-palette]")).toHaveCount(0);
  expect(await page.locator("[data-agent-skill-item]").count()).toBe(0);
});

test("有技能时输入 `/` 列出条目（名称/描述/插件名徽标）并可过滤", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SKILL_MANIFEST);
  await openSidebar(page);
  await sidebarInput(page).fill("/");
  await expect(page.locator("[data-agent-skill-palette]")).toBeVisible();
  const item = page.locator("[data-agent-skill-item]");
  await expect(item).toHaveCount(1);
  await expect(item).toContainText("演示技能");
  await expect(item).toContainText("用于演示技能目录");
  await expect(item).toContainText("demo-pack");
  await expect(item).toContainText("演示");

  // 主输入框 `/` 后继续输入也参与过滤（编辑斜杠体验）。
  await sidebarInput(page).fill("/不存在");
  await expect(page.locator("[data-agent-skill-item]")).toHaveCount(0);
  await expect(page.locator("[data-agent-skill-empty]")).toBeVisible();
  await sidebarInput(page).fill("/演示");
  await expect(page.locator("[data-agent-skill-item]")).toHaveCount(1);

  await sidebarInput(page).fill("/");
  await page.locator("[data-agent-skill-filter]").fill("不存在");
  await expect(page.locator("[data-agent-skill-item]")).toHaveCount(0);
  await expect(page.locator("[data-agent-skill-empty]")).toBeVisible();
});

test("Esc 关闭浮层且输入严格保留、无残留节点", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SKILL_MANIFEST);
  await openSidebar(page);
  const input = sidebarInput(page);
  await input.fill("/");
  await expect(page.locator("[data-agent-skill-palette]")).toBeVisible();
  await input.press("Escape");
  await expect(page.locator("[data-agent-skill-palette]")).toHaveCount(0);
  expect(await page.locator("[data-agent-skill-item]").count()).toBe(0);
  await expect(input).toHaveValue("/");
});

test("选择技能进入回合：标注插件名/技能名/权限且显式上下文全文出现 1 次", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SKILL_MANIFEST);
  await openSidebar(page);
  await sidebarInput(page).fill("/");
  await page.locator("[data-agent-skill-item]").click();
  await expect(page.locator("[data-agent-skill-palette]")).toHaveCount(0);
  await expect(sidebarInput(page)).toHaveValue("");

  await sidebarInput(page).fill("帮我改文档，给出建议");
  await page.locator("[data-agent-sidebar] [data-ai-send]").click();
  await page.waitForTimeout(300);
  const confirm = page.locator("[data-ai-confirm-ok]");
  await expect
    .poll(async () => {
      if (await confirm.isVisible().catch(() => false)) return "confirm";
      return (await page.locator("[data-agent-skill-badge]").count()) > 0
        ? "done"
        : "pending";
    })
    .not.toBe("pending");
  if (await confirm.isVisible().catch(() => false)) await confirm.click();

  const badge = page.locator("[data-agent-skill-badge]");
  await expect(badge).toHaveCount(1);
  await expect(badge.locator("[data-agent-skill-name-label]")).toHaveText(
    "演示技能",
  );
  await expect(badge.locator("[data-agent-skill-plugin-badge]")).toHaveText(
    "demo-pack",
  );
  await expect(badge.locator("[data-agent-skill-permission]")).toContainText(
    "doc:write",
  );

  const lastArgs = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_explicit_skill__?: {
            pluginId: string;
            name: string;
            marker: string;
            systemContext: string;
          };
        }
      ).__biaoyue_explicit_skill__,
  );
  expect(lastArgs?.pluginId).toBe("demo-pack");
  expect(lastArgs?.name).toBe("演示技能");
  const occurrences = lastArgs
    ? lastArgs.systemContext.split(lastArgs.marker).length - 1
    : 0;
  expect(occurrences).toBe(1);
});

test("技能回合改文档只出 Pending Suggestion（接受前源文件不变）", async ({
  page,
}) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SKILL_MANIFEST);
  const content = "# 标题\n\n这是正文段落，用于修改建议验证。\n";
  await page.evaluate(
    ([file, text]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(file, text, "skill-suggestion.md");
    },
    ["/tmp/skill-suggestion.md", content] as const,
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { scene: string } };
            }
          ).__biaoyue_store__.getState().scene,
      ),
    )
    .toBe("workspace");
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

  // mock 的 suggestion_create 分支要求带 handleId 的回合（与既有 suggestion e2e 同路径）。
  const handle = await page.evaluate(async () => {
    const w = window as unknown as {
      __TAURI_INTERNALS__: {
        invoke: (cmd: string, args: unknown) => Promise<{ id: string }>;
      };
      __biaoyue_store__: {
        getState: () => {
          activeTabId: string;
          setTabDocumentHandle: (tabId: string, handle: unknown) => void;
        };
      };
    };
    const tabId = w.__biaoyue_store__.getState().activeTabId;
    const h = await w.__TAURI_INTERNALS__.invoke("document_open_handle", {
      path: "/tmp/skill-suggestion.md",
    });
    w.__biaoyue_store__.getState().setTabDocumentHandle(tabId, h);
    return h.id as string;
  });
  expect(handle).toBeTruthy();

  await openSidebar(page);
  await sidebarInput(page).fill("/");
  await page.locator("[data-agent-skill-item]").click();
  await sidebarInput(page).fill("建议");
  await page.locator("[data-agent-sidebar] [data-ai-send]").click();
  const confirm = page.locator("[data-ai-confirm-ok]");
  await expect
    .poll(async () => {
      if (await confirm.isVisible().catch(() => false)) return "confirm";
      return (await page.locator("[data-suggestion-card]").count()) > 0
        ? "done"
        : "pending";
    })
    .not.toBe("pending");
  if (await confirm.isVisible().catch(() => false)) await confirm.click();

  await expect(page.locator("[data-suggestion-card]")).toHaveCount(1);
  const saved = await page.evaluate(
    () =>
      (window as unknown as { __save_calls__?: unknown[] }).__save_calls__ ??
      [],
  );
  expect(saved).toEqual([]);
  const docText = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { tabs: Record<string, { content: string }> };
          };
        }
      ).__biaoyue_store__.getState().tabs[
        (
          window as unknown as {
            __biaoyue_store__: { getState: () => { activeTabId: string } };
          }
        ).__biaoyue_store__.getState().activeTabId
      ]?.content ?? "",
  );
  expect(docText).toBe(content);
});

test("斜杠 skill 条目触发进入技能回合（A-3.4 收口）", async ({ page }) => {
  await boot(page);
  await importV4Package(page, "demo-pack", V4_SKILL_SLASH_MANIFEST);
  await page.evaluate(
    ([file, text]) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(file, text, "slash-skill.md");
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
    ["/tmp/slash-skill.md", "正文\n"] as const,
  );

  // 技能目录 store 在 Agent 边栏挂载时加载；斜杠入口的标注补全（票 2.2 /
  // A-4.2）按 {pluginId,name} 反查它，故先打开边栏并等待技能列出。
  await openSidebar(page);
  await sidebarInput(page).fill("/");
  await expect(page.locator("[data-agent-skill-item]")).toHaveCount(1);
  await sidebarInput(page).fill("");

  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("/");
  await expect(page.locator(".mdb-slash-menu")).toBeVisible();
  await page
    .locator('.mdb-slash-item[data-cmd="plugin:demo-pack:run-skill"]')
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
              agentSidebarOpen: boolean;
            };
          };
        }
      ).__biaoyue_ai_store__?.getState().pendingSkill ?? null,
  );
  expect(pending).not.toBeNull();
  expect(pending!.name).toBe("运行演示技能");
  expect(pending!.pluginId).toBe("demo-pack");
  // A-4.2：斜杠入口的标注也含真实插件名与权限（反查技能目录补全）。
  expect(pending!.pluginName).toBe("演示包");
  expect(pending!.permissions).toContain("slash:add");
});
