import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 全链汇验（票 3.1 / agent-citations-suggestions）：
 * docx / xlsx / drawio 当前文档问答 → 引用 chip 定位 → Pending Suggestion →
 * 接受（单事务 + 一步 undo）/ stale → 多会话切换与刷新恢复。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/agent-citations-suggestions");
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
          (
            window as unknown as {
              __biaoyue_store__: { getState: () => { scene: string } };
            }
          ).__biaoyue_store__.getState().scene,
      ),
    )
    .toBe("workspace");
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

async function setEditMode(page: Page): Promise<void> {
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: "edit") => void };
        };
      }
    ).__biaoyue_store__.getState().setEditorMode("edit");
  });
}

async function docText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { focusedPaneId: string } };
      __biaoyue_editor_ref__: {
        getEditorView: (
          panelId: string,
        ) => { state: { doc: { toString: () => string } } } | null;
      };
    };
    const panelId = w.__biaoyue_store__.getState().focusedPaneId;
    return w.__biaoyue_editor_ref__.getEditorView(panelId)?.state.doc.toString() ?? "";
  });
}

function stripFrontmatter(text: string): string {
  return text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
}

test("全链 A：DOCX/XLSX/DRAWIO 问答 → 引用 chip 定位 → 会话切换与刷新恢复", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await boot(page);

  // DOCX 当前文档问答 + chip 定位 data-biaoyue-anchor。
  const docxTab = await openFile(page, "/tmp/final/a.docx", "mock-docx", "全链文档");
  await attachHandle(page, docxTab, "/tmp/final/a.docx");
  await openSidebar(page);
  await ask(page, "当前文档讲了什么？");
  const blockKey = await page.evaluate(
    () =>
      (
        window as unknown as {
          FIDELITY_DOCX_STRUCTURE: Array<{ blockKey: string }>;
        }
      ).FIDELITY_DOCX_STRUCTURE[0].blockKey,
  );
  const anchor = page.locator(`[data-biaoyue-anchor="${blockKey}"]`);
  await expect(anchor).toHaveCount(1);
  await page.locator('[data-citation-chip="ev-1"]').last().click();
  await expect(anchor).toBeVisible();
  expect(await page.locator("[data-agent-sidebar]").innerText()).not.toContain("[[ev:");

  // XLSX 切换：当前文档证据锚点跟随；chip 定位工作表。
  const xlsxTab = await openFile(page, "/tmp/final/b.xlsx", "mock-xlsx", "全链表格");
  await attachHandle(page, xlsxTab, "/tmp/final/b.xlsx");
  await ask(page, "当前文档讲了什么？");
  await page.locator('[data-citation-chip="ev-1"]').last().click();
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
  await expect(
    page.locator('[data-testid="xlsx-sheet-tab"][data-active="true"]').first(),
  ).toBeVisible();

  // DRAWIO 切换：页单元锚点定位（page:page1）。
  const drawioTab = await openFile(page, "/tmp/final/c.drawio", "mock-drawio", "全链流程图");
  await attachHandle(page, drawioTab, "/tmp/final/c.drawio");
  await ask(page, "当前文档讲了什么？");
  await page.locator('[data-citation-chip="ev-1"]').last().click();
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
  await expect(
    page
      .locator('[data-testid="drawio-page-tab"][data-page-id="page1"]')
      .first(),
  ).toBeVisible();
  expect(await page.locator("[data-agent-sidebar]").innerText()).not.toContain("[[ev:");
  await page.screenshot({ path: path.join(ART, "checkpoint-full-chain.png") });

  // 多会话切换 + 刷新恢复。
  const msgCount = await page.locator("[data-ai-message]").count();
  expect(msgCount).toBeGreaterThanOrEqual(6);
  await page.locator('[data-testid="agent-session-new"]').click();
  await expect(page.locator("[data-ai-message]")).toHaveCount(0);
  await page
    .locator('[data-session-item][data-session-id="default"] [data-session-title]')
    .click();
  await expect(page.locator("[data-ai-message]")).toHaveCount(msgCount);

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setScene: (s: string) => void };
        };
      }
    ).__biaoyue_store__.getState().setScene("workspace");
  });
  await openSidebar(page);
  await page
    .locator('[data-session-item][data-session-id="default"] [data-session-title]')
    .click();
  await expect(page.locator("[data-ai-message]")).toHaveCount(msgCount);
});

test("全链 B：建议卡接受 → 一步 undo → 新建议 stale 不覆盖用户编辑", async ({
  page,
}) => {
  test.setTimeout(90_000);
  await boot(page);

  const tab = await openFile(page, "/tmp/final/s.md", BEFORE, "全链建议");
  await attachHandle(page, tab, "/tmp/final/s.md");
  await setEditMode(page);
  await expect.poll(() => docText(page)).toBe(BEFORE);
  await openSidebar(page);
  await ask(page, "帮我生成修改建议");
  await expect(page.locator("[data-suggestion-card]")).toHaveCount(1);
  await page.locator("[data-suggestion-accept]").last().click();
  await expect(
    page.locator("[data-suggestion-card]").last(),
  ).toHaveAttribute("data-suggestion-status", "accepted");
  await expect.poll(async () => stripFrontmatter(await docText(page))).toBe(AFTER);
  await page.keyboard.press("Meta+z");
  await expect.poll(async () => stripFrontmatter(await docText(page))).toBe(BEFORE);

  // 第二条建议（新文件）：用户先编辑 → 接受置 stale 且保持用户编辑。
  const staleTab = await openFile(page, "/tmp/final/stale.md", BEFORE, "全链过期");
  await attachHandle(page, staleTab, "/tmp/final/stale.md");
  await setEditMode(page);
  await expect.poll(() => docText(page)).toBe(BEFORE);
  await ask(page, "请再生成修改建议");
  await expect(page.locator("[data-suggestion-card]")).toHaveCount(2);
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { focusedPaneId: string } };
      __biaoyue_editor_ref__: {
        getEditorView: (panelId: string) => {
          dispatch: (spec: { changes: { from: number; insert: string } }) => void;
        } | null;
      };
    };
    w.__biaoyue_editor_ref__
      .getEditorView(w.__biaoyue_store__.getState().focusedPaneId)
      ?.dispatch({ changes: { from: 0, insert: "用户新增 " } });
  });
  await expect.poll(() => docText(page)).toContain("用户新增 ");
  await expect(
    page.locator("[data-suggestion-card][data-suggestion-status='pending']"),
  ).toHaveCount(1);
  await page.locator("[data-suggestion-accept]").last().click();
  await expect(
    page.locator("[data-suggestion-card][data-suggestion-status='stale']"),
  ).toHaveCount(1);
  const live = await docText(page);
  expect(live).toContain("用户新增 ");
  expect(live).toContain(BEFORE);
  expect(live).not.toContain(AFTER);
  await page.screenshot({ path: path.join(ART, "full-chain-stale.png") });
});
