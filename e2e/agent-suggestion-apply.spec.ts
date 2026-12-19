import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * Pending Suggestion 应用事务（agent-citations-suggestions 2.7 / design §D6）：
 * panelId+tabId 路由、stale 防护、单次 CM6 事务 + 一步 undo、batch hunk 独立接受、
 * 目标页签关闭 targetClosed、audit append-only。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2864");
mkdirSync(ART, { recursive: true });

const BEFORE = "这是正文段落，用于选区与证据卡验证。";
const AFTER = "修改后的" + BEFORE;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(
  page: Page,
  file: string,
  content: string,
  title: string,
): Promise<string> {
  const tabId = await page.evaluate(
    ([p, c, t]) => {
      const w = window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        __biaoyue_store__: { getState: () => { activeTabId: string } };
      };
      w.__biaoyue_openFile__(p, c, t);
      return w.__biaoyue_store__.getState().activeTabId;
    },
    [file, content, title],
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as unknown as {
            __biaoyue_store__: { getState: () => { scene: string } };
          }).__biaoyue_store__.getState().scene,
      ),
    )
    .toBe("workspace");
  // 切到编辑态让 CM6 EditorView 装载当前文档内容（应用事务在 live view 上）。
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (mode: "edit") => void };
        };
      }
    ).__biaoyue_store__.getState().setEditorMode("edit");
  });
  await expect.poll(() => docText(page)).toBe(content);
  return tabId;
}

async function attachHandle(
  page: Page,
  tabId: string,
  filePath: string,
): Promise<{ id: string }> {
  return page.evaluate(
    async ([id, p]) => {
      const w = window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (
            cmd: string,
            args: Record<string, unknown>,
          ) => Promise<{ id: string }>;
        };
        __biaoyue_store__: {
          getState: () => {
            setTabDocumentHandle: (
              tabId: string,
              handle: Record<string, unknown>,
            ) => void;
          };
        };
      };
      const handle = await w.__TAURI_INTERNALS__.invoke(
        "document_open_handle",
        { path: p },
      );
      w.__biaoyue_store__.getState().setTabDocumentHandle(id, handle);
      return { id: handle.id };
    },
    [tabId, filePath],
  );
}

async function openSidebar(page: Page): Promise<void> {
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
}

async function ask(page: Page, question: string): Promise<void> {
  const before = await page
    .locator("[data-ai-message][data-role='assistant']")
    .count();
  await page.locator("[data-ai-input]").fill(question);
  await page.locator("[data-ai-send]").click();
  const confirm = page.locator("[data-ai-confirm-ok]");
  await expect
    .poll(async () => {
      if (await confirm.isVisible().catch(() => false)) return "confirm";
      const n = await page
        .locator("[data-ai-message][data-role='assistant']")
        .count();
      return n > before ? "done" : "pending";
    })
    .not.toBe("pending");
  if (await confirm.isVisible().catch(() => false)) await confirm.click();
  await expect
    .poll(() =>
      page.locator("[data-ai-message][data-role='assistant']").count(),
    )
    .toBeGreaterThan(before);
}

async function docText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { focusedPaneId: string } };
      __biaoyue_editor_ref__: {
        getEditorView: (
          panelId: string,
        ) => { state: { doc: { toString: () => string } } } | null;
        getActiveEditorView: () => {
          state: { doc: { toString: () => string } };
        } | null;
      };
    };
    const panelId = w.__biaoyue_store__.getState().focusedPaneId;
    const view =
      w.__biaoyue_editor_ref__.getEditorView(panelId) ??
      w.__biaoyue_editor_ref__.getActiveEditorView();
    return view?.state.doc.toString() ?? "";
  });
}

async function bodyText(page: Page): Promise<string> {
  const raw = await docText(page);
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
}

async function suggestionsMap(page: Page) {
  return page.evaluate(() => {
    const raw = window.localStorage.getItem("biaoyue.mock.suggestions");
    return JSON.parse(raw ?? "{}") as Record<
      string,
      {
        turnId: string;
        status: string;
        panelId?: string;
        tabId?: string;
        undoRecord?: unknown;
        hunks?: Array<{ id: string; status: string; undoRecord?: unknown }>;
      }
    >;
  });
}

async function auditList(page: Page) {
  return page.evaluate(() => {
    const raw = window.localStorage.getItem("biaoyue.mock.suggestions.audit");
    return JSON.parse(raw ?? "[]") as Array<Record<string, unknown>>;
  });
}

test("接受：单次 CM6 事务应用 + 一步 undo 回到 beforeText", async ({ page }) => {
  await boot(page);
  const tabId = await openFile(page, "/tmp/sug/apply.md", BEFORE, "应用建议");
  await attachHandle(page, tabId, "/tmp/sug/apply.md");
  await openSidebar(page);
  await ask(page, "帮我生成修改建议");

  await expect(page.locator("[data-suggestion-card]")).toHaveCount(1);
  expect(await docText(page)).toBe(BEFORE);
  await page.locator("[data-suggestion-accept]").click();
  await expect(page.locator("[data-suggestion-card]")).toHaveAttribute(
    "data-suggestion-status",
    "accepted",
  );
  await expect.poll(() => bodyText(page)).toBe(AFTER);
  await expect(page.locator("[data-suggestion-accept]")).toHaveCount(0);

  const map = await suggestionsMap(page);
  const rec = Object.values(map)[0];
  expect(rec.status).toBe("accepted");
  expect(rec.hunks?.[0]?.status).toBe("accepted");
  expect(rec.undoRecord).toBeTruthy();
  expect(rec.hunks?.[0]?.undoRecord).toBeTruthy();
  const audit = await auditList(page);
  expect(audit.length).toBeGreaterThanOrEqual(2);
  expect(audit[0].event).toBe("created");
  expect(audit.some((e) => e.event === "accepted")).toBe(true);
  await page.screenshot({ path: path.join(ART, "01-suggestion-accepted.png") });

  // 一步 undo：一次撤销回到 beforeText。
  await page.keyboard.press("Meta+z");
  await expect.poll(() => bodyText(page)).toBe(BEFORE);
});

test("stale：接受前编辑文档 → 置 stale 且绝不覆盖用户编辑", async ({ page }) => {
  await boot(page);
  const tabId = await openFile(page, "/tmp/sug/stale.md", BEFORE, "过期建议");
  await attachHandle(page, tabId, "/tmp/sug/stale.md");
  await openSidebar(page);
  await ask(page, "帮我生成修改建议");
  await expect(page.locator("[data-suggestion-card]")).toHaveCount(1);

  const userText = "用户新增 " + BEFORE;
  await page.evaluate(
    ([insert]) => {
      const w = window as unknown as {
        __biaoyue_store__: { getState: () => { focusedPaneId: string } };
        __biaoyue_editor_ref__: {
          getEditorView: (panelId: string) => {
            dispatch: (spec: { changes: { from: number; insert: string } }) => void;
          } | null;
        };
      };
      const v = w.__biaoyue_editor_ref__.getEditorView(
        w.__biaoyue_store__.getState().focusedPaneId,
      );
      v?.dispatch({ changes: { from: 0, insert } });
    },
    ["用户新增 "],
  );
  await expect.poll(() => docText(page)).toBe(userText);

  await page.locator("[data-suggestion-accept]").click();
  await expect(page.locator("[data-suggestion-card]")).toHaveAttribute(
    "data-suggestion-status",
    "stale",
  );
  await expect(page.locator("[data-suggestion-accept]")).toHaveCount(0);
  expect(await docText(page)).toBe(userText);

  const rec = Object.values(await suggestionsMap(page))[0];
  expect(rec.status).toBe("stale");
  expect(rec.hunks?.[0]?.status).toBe("stale");
  const audit = await auditList(page);
  expect(audit.some((e) => e.event === "stale")).toBe(true);
  await page.screenshot({ path: path.join(ART, "02-suggestion-stale.png") });
});

test("targetClosed：目标页签已关 → 结构化失败且其它页签不变", async ({
  page,
}) => {
  await boot(page);
  const tab1 = await openFile(page, "/tmp/sug/t1.md", BEFORE, "目标页签");
  await attachHandle(page, tab1, "/tmp/sug/t1.md");
  await openSidebar(page);
  await ask(page, "帮我生成修改建议");
  await expect(page.locator("[data-suggestion-card]")).toHaveCount(1);
  const turnId = Object.keys(await suggestionsMap(page))[0];
  expect(turnId).toBeTruthy();

  const otherContent = "另一页签内容。";
  await openFile(page, "/tmp/sug/t2.md", otherContent, "其它页签");
  const result = await page.evaluate(
    async ([id]) => {
      const st = (
        window as unknown as {
          __biaoyue_ai_store__: {
            getState: () => {
              acceptSuggestion: (
                turnId: string,
              ) => Promise<{ kind: string }>;
            };
          };
        }
      ).__biaoyue_ai_store__.getState();
      return st.acceptSuggestion(id ?? "");
    },
    [turnId],
  );
  expect(result.kind).toBe("targetClosed");
  expect(await docText(page)).toBe(otherContent);
  const rec = (await suggestionsMap(page))[turnId];
  expect(rec.status).toBe("pending");
  await page.screenshot({
    path: path.join(ART, "03-suggestion-target-closed.png"),
  });
});

test("batch 两 hunk：只接受第 2 个，第 1 个不应用且审计 append-only", async ({
  page,
}) => {
  await boot(page);
  const content = "甲段。\n\n乙段。";
  const tabId = await openFile(page, "/tmp/sug/batch.md", content, "批量建议");
  await attachHandle(page, tabId, "/tmp/sug/batch.md");
  await openSidebar(page);

  await page.evaluate(async ([id]) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => {
          activeTabId: string;
          focusedPaneId: string;
        };
      };
      __biaoyue_ai_store__: {
        getState: () => { loadSuggestions: () => Promise<void> };
      };
    };
    const store = w.__biaoyue_store__.getState();
    const turnId = "turn-batch-e2e";
    const rec = {
      id: "sug-" + turnId,
      turnId,
      docKey: "doc:/tmp/sug/batch.md",
      sourceId: "local-doc",
      panelId: store.focusedPaneId,
      tabId: id,
      baseRevision: "rev",
      batchId: "batch-e2e",
      anchor: { kind: "range", from: 0, to: 3, headingPath: [], beforeHash: "x" },
      contextBefore: "",
      contextAfter: "",
      beforeText: "甲段。",
      afterText: "改甲。",
      status: "pending",
      createdAt: new Date().toISOString(),
      decidedAt: null,
      undoRecord: null,
      hunks: [
        {
          id: "sug-turn-batch-e2e-h1",
          anchor: { kind: "range", from: 0, to: 3 },
          contextBefore: "",
          contextAfter: "",
          beforeText: "甲段。",
          afterText: "改甲。",
          status: "pending",
          decidedAt: null,
          undoRecord: null,
        },
        {
          id: "sug-turn-batch-e2e-h2",
          anchor: { kind: "range", from: 5, to: 8 },
          contextBefore: "",
          contextAfter: "",
          beforeText: "乙段。",
          afterText: "改乙。",
          status: "pending",
          decidedAt: null,
          undoRecord: null,
        },
      ],
    };
    window.localStorage.setItem(
      "biaoyue.mock.suggestions",
      JSON.stringify({ [turnId]: rec }),
    );
    window.localStorage.setItem(
      "biaoyue.mock.suggestions.audit",
      JSON.stringify([
        {
          event: "created",
          turnId,
          hunkId: "sug-turn-batch-e2e-h1",
          at: "2026-01-01T00:00:00.000Z",
        },
      ]),
    );
    await w.__biaoyue_ai_store__.getState().loadSuggestions();
  }, [tabId]);

  await expect(page.locator("[data-suggestion-hunk]")).toHaveCount(2);
  const h2Accept = page.locator(
    '[data-suggestion-hunk-id="sug-turn-batch-e2e-h2"] [data-suggestion-hunk-accept]',
  );
  await h2Accept.click();
  await expect.poll(() => docText(page)).toBe("甲段。\n\n改乙。");
  const text = await docText(page);
  expect(text).not.toContain("改甲。");
  expect(text).not.toContain("乙段。");

  const rec = (await suggestionsMap(page))["turn-batch-e2e"];
  expect(rec.hunks?.[0]?.status).toBe("pending");
  expect(rec.hunks?.[1]?.status).toBe("accepted");
  expect(rec.hunks?.[1]?.undoRecord).toBeTruthy();
  const audit = await auditList(page);
  expect(audit.length).toBeGreaterThanOrEqual(2);
  expect(audit[0]).toEqual({
    event: "created",
    turnId: "turn-batch-e2e",
    hunkId: "sug-turn-batch-e2e-h1",
    at: "2026-01-01T00:00:00.000Z",
  });
  expect(audit[audit.length - 1].event).toBe("accepted");
  await page.screenshot({
    path: path.join(ART, "04-suggestion-batch-hunk.png"),
  });
});
