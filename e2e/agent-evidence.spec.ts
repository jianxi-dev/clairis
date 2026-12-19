import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 上下文快照 + 证据包 + 证据卡（agent-citations-suggestions 2.4 / design §D3、§D4）。
 *
 * 走 e2e/mocks/tauri-mock.js：证据卡落 localStorage（biaoyue.mock.evidence），
 * 模拟 user-state/evidence/<id>.json；run_agent_turn 记录完整 args 供断言。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2861");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(page: Page, p: string, title: string): Promise<void> {
  await page.evaluate(
    ([file, t]) => {
      const w = window as unknown as {
        __biaoyue_openFile__: (
          path: string,
          content: string,
          title: string,
        ) => void;
      };
      w.__biaoyue_openFile__(
        file,
        `# ${t}\n\n这是正文段落，用于选区与证据卡验证。`,
        t,
      );
    },
    [p, title],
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
}

async function openSidebar(page: Page): Promise<void> {
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
}

async function selectParagraph(page: Page): Promise<void> {
  const para = page.locator(".preview-content p").first();
  await para.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

test("存为证据卡：选区 → 卡片出现并落 mock 用户状态", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/ev/a.md", "证据一");
  await openSidebar(page);

  await expect(page.locator("[data-evidence-list]")).toHaveAttribute(
    "data-empty",
    "true",
  );

  await selectParagraph(page);
  await expect(page.locator("[data-evidence-save]")).toBeVisible();
  await page.locator("[data-evidence-save]").click();

  await expect(page.locator("[data-evidence-card]")).toHaveCount(1);
  const id = await page
    .locator("[data-evidence-card]")
    .first()
    .getAttribute("data-evidence-id");
  expect(id).toMatch(/^ev-/);

  const stored = await page.evaluate(
    () => window.localStorage.getItem("biaoyue.mock.evidence"),
  );
  expect(stored).toBeTruthy();
  const map = JSON.parse(stored ?? "{}") as Record<
    string,
    { sourceRef: { revision: string }; text: string; revision: string }
  >;
  const card = map[id ?? ""];
  expect(card).toBeTruthy();
  expect(card.sourceRef).toBeTruthy();
  expect(card.text).toContain("正文段落");
  expect(card.revision).toBeTruthy();
  expect(card.sourceRef.revision).toBe(card.revision);
  await shot(page, "01-evidence-card-saved");
});

test("快照冻结：发送后编辑文档，已存快照 baseRevision 不变", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/tmp/ev/b.md", "证据二");
  await openSidebar(page);
  await selectParagraph(page);

  await page.locator("[data-ai-input]").fill("总结一下这段");
  await page.locator("[data-ai-send]").click();
  const confirm = page.locator("[data-ai-confirm-ok]");
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.click();
  }
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBeGreaterThanOrEqual(2);

  const before = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_ai_store__: {
        getState: () => {
          sessions: Record<
            string,
            {
              messages: Array<{
                role: string;
                snapshot?: {
                  panelId: string;
                  tabId: string;
                  activeTabId: string;
                  path: string;
                  baseRevision: string;
                  selection: { from: number; to: number };
                  beforeText: string;
                } | null;
              }>;
            }
          >;
          activeSessionId: string;
        };
      };
    };
    const state = w.__biaoyue_ai_store__.getState();
    const session = state.sessions[state.activeSessionId];
    const user = session?.messages.find((m) => m.role === "user");
    return {
      snapshot: user?.snapshot ?? null,
      tabId: user?.snapshot?.tabId ?? "",
      hasSession: Boolean(session),
      messageCount: session?.messages.length ?? 0,
      activeSessionId: state.activeSessionId,
    };
  });
  expect(before.hasSession).toBe(true);
  expect(before.messageCount).toBeGreaterThanOrEqual(2);
  expect(before.snapshot).toBeTruthy();
  for (const key of [
    "panelId",
    "tabId",
    "activeTabId",
    "path",
    "baseRevision",
    "selection",
    "beforeText",
  ]) {
    expect(before.snapshot).toHaveProperty(key);
  }
  const frozenRevision = before.snapshot?.baseRevision;
  expect(frozenRevision).toBeTruthy();
  await shot(page, "02-snapshot-frozen");

  await page.evaluate((tabId) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { updateTabContent: (id: string, c: string) => number };
      };
    };
    w.__biaoyue_store__.getState().updateTabContent(tabId, "# 改了\n\n新内容。");
  }, before.tabId);

  const after = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_ai_store__: {
        getState: () => {
          sessions: Record<
            string,
            {
              messages: Array<{
                role: string;
                snapshot?: { baseRevision: string } | null;
              }>;
            }
          >;
          activeSessionId: string;
        };
      };
    };
    const state = w.__biaoyue_ai_store__.getState();
    const session = state.sessions[state.activeSessionId];
    const user = session?.messages.find((m) => m.role === "user");
    return user?.snapshot?.baseRevision ?? null;
  });
  expect(after).toBe(frozenRevision);
});

test("证据包：只发问题，evidence 数组键集严格六项且预算内", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/tmp/ev/c.md", "证据三");
  await openSidebar(page);
  await selectParagraph(page);

  await page.locator("[data-ai-input]").fill("润色一下");
  await page.locator("[data-ai-send]").click();
  const confirm = page.locator("[data-ai-confirm-ok]");
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.click();
  }
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBeGreaterThanOrEqual(2);

  const args = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_agent_calls__: Array<{
            messages: Array<{ role: string; content: string }>;
            evidence?: Array<Record<string, unknown>>;
          }>;
        }
      ).__biaoyue_agent_calls__.at(-1),
  );
  expect(args).toBeTruthy();
  expect(args?.messages).toHaveLength(1);
  expect(args?.messages[0].role).toBe("user");
  expect(args?.messages[0].content).toBe("润色一下");

  const evidence = args?.evidence ?? [];
  expect(evidence.length).toBeGreaterThan(0);
  for (const unit of evidence) {
    expect(Object.keys(unit).sort()).toEqual([
      "evidenceId",
      "gaps",
      "score",
      "sourceRef",
      "text",
      "unitKind",
    ]);
    expect(unit.evidenceId as string).toMatch(/^ev-/);
    const bytes = new TextEncoder().encode(unit.text as string).length;
    expect(bytes).toBeLessThanOrEqual(8192);
  }
  const packBytes = new TextEncoder().encode(JSON.stringify(evidence)).length;
  expect(packBytes).toBeLessThanOrEqual(40960);
  await shot(page, "04-evidence-pack-sent");
});

test("删除证据卡：卡片清零、mock 存储移除、索引写恒为 0", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/tmp/ev/d.md", "证据四");
  await openSidebar(page);
  await selectParagraph(page);
  await page.locator("[data-evidence-save]").click();
  await expect(page.locator("[data-evidence-card]")).toHaveCount(1);
  const id = await page
    .locator("[data-evidence-card]")
    .first()
    .getAttribute("data-evidence-id");

  await page.locator("[data-evidence-delete]").first().click();
  await expect(page.locator("[data-evidence-card]")).toHaveCount(0);

  const stored = await page.evaluate(
    () => window.localStorage.getItem("biaoyue.mock.evidence"),
  );
  const map = JSON.parse(stored ?? "{}") as Record<string, unknown>;
  expect(map[id ?? ""]).toBeUndefined();

  const indexWrites = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_index_writes__: number }
      ).__biaoyue_index_writes__,
  );
  expect(indexWrites).toBe(0);
  await shot(page, "03-evidence-card-deleted");
});
