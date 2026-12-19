import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 当前文档问答（agent-citations-suggestions 2.5 / design §D5）：
 * 临时 DocumentHandle 句柄路由的结构读取，docx / xlsx / drawio 证据锚点跟随当前文档。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2862");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(
  page: Page,
  p: string,
  title: string,
  content: string,
): Promise<string> {
  const tabId = await page.evaluate(
    ([file, c, t]) => {
      const w = window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        __biaoyue_store__: { getState: () => { activeTabId: string } };
      };
      w.__biaoyue_openFile__(file, c, t);
      return w.__biaoyue_store__.getState().activeTabId;
    },
    [p, content, title],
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
): Promise<{ id: string; revision: string }> {
  return page.evaluate(
    async ([id, p]) => {
      const w = window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (
            cmd: string,
            args: Record<string, unknown>,
          ) => Promise<{ id: string; revision: string }>;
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
      return { id: handle.id, revision: handle.revision };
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
      const count = await page
        .locator("[data-ai-message][data-role='assistant']")
        .count();
      return count > before ? "done" : "pending";
    })
    .not.toBe("pending");
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.click();
  }
  await expect
    .poll(() =>
      page.locator("[data-ai-message][data-role='assistant']").count(),
    )
    .toBeGreaterThan(before);
}

async function lastCall(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_agent_calls__: Array<{
            handleId?: string;
            messages: Array<{ role: string; content: string }>;
          }>;
        }
      ).__biaoyue_agent_calls__.at(-1),
  );
}

async function lastReply(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_agent_replies__: Array<{
            text: string;
            citations?: Array<{
              evidenceId: string;
              sourceRef: {
                kind: string;
                locator: Record<string, unknown>;
              };
            }>;
            evidence?: Array<Record<string, unknown>>;
            toolErrors?: Array<{ tool: string; kind: string }>;
          }>;
        }
      ).__biaoyue_agent_replies__.at(-1),
  );
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

test("DOCX 当前文档问答：句柄路由 + blockKey 证据锚点", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/qa/sample.docx", "Word 文档", "mock-docx");
  const tabId = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_store__: { getState: () => { activeTabId: string } };
        }
      ).__biaoyue_store__.getState().activeTabId,
  );
  const handle = await attachHandle(page, tabId, "/tmp/qa/sample.docx");
  await openSidebar(page);
  await ask(page, "当前文档讲了什么？");

  const call = await lastCall(page);
  expect(call?.handleId).toBe(handle.id);
  expect(call?.messages).toEqual([
    { role: "user", content: "当前文档讲了什么？" },
  ]);

  const reply = await lastReply(page);
  expect(reply?.text).toContain("基于当前文档");
  const citations = reply?.citations ?? [];
  expect(citations.length).toBeGreaterThanOrEqual(1);
  const expectedBlockKey = await page.evaluate(
    () =>
      (
        window as unknown as {
          FIDELITY_DOCX_STRUCTURE: Array<{ blockKey: string }>;
        }
      ).FIDELITY_DOCX_STRUCTURE[0].blockKey,
  );
  expect(citations[0].sourceRef.kind).toBe("docx");
  expect(citations[0].sourceRef.locator.unitId).toBe(expectedBlockKey);
  expect((reply?.evidence ?? []).length).toBeGreaterThanOrEqual(1);
  for (const unit of reply?.evidence ?? []) {
    expect(Object.keys(unit).sort()).toEqual([
      "evidenceId",
      "gaps",
      "score",
      "sourceRef",
      "text",
      "unitKind",
    ]);
  }
  await shot(page, "01-docx-qa");
});

test("XLSX → DRAWIO 切换：证据锚点跟随当前文档，旧证据残留为 0", async ({
  page,
}) => {
  await boot(page);
  const xlsxTab = await openFile(
    page,
    "/tmp/qa/sample.xlsx",
    "表格文档",
    "mock-xlsx",
  );
  const xlsxHandle = await attachHandle(
    page,
    xlsxTab,
    "/tmp/qa/sample.xlsx",
  );
  await openSidebar(page);
  await ask(page, "当前文档讲了什么？");

  let call = await lastCall(page);
  expect(call?.handleId).toBe(xlsxHandle.id);
  let reply = await lastReply(page);
  let citations = reply?.citations ?? [];
  expect(citations.length).toBeGreaterThanOrEqual(1);
  const xlsxLocator = citations[0].sourceRef.locator;
  expect(xlsxLocator.sheet).toBeTruthy();
  expect(xlsxLocator.range).toBeTruthy();
  await shot(page, "02-xlsx-qa");

  const drawioTab = await openFile(
    page,
    "/tmp/qa/sample.drawio",
    "流程图文档",
    "mock-drawio",
  );
  const drawioHandle = await attachHandle(
    page,
    drawioTab,
    "/tmp/qa/sample.drawio",
  );
  await ask(page, "当前文档讲了什么？");

  call = await lastCall(page);
  expect(call?.handleId).toBe(drawioHandle.id);
  expect(call?.handleId).not.toBe(xlsxHandle.id);
  reply = await lastReply(page);
  citations = reply?.citations ?? [];
  expect(citations.length).toBeGreaterThanOrEqual(1);
  const drawioLocator = citations[0].sourceRef.locator;
  expect(drawioLocator.unitId).toBeTruthy();
  expect(drawioLocator.sheet).toBeUndefined();
  const oldDocResidual = citations.filter((c) => c.sourceRef.locator.sheet).length;
  expect(oldDocResidual).toBe(0);
  await shot(page, "03-drawio-qa");
});

test("workspace_search 不启用：未知工具错误且零搜索", async ({ page }) => {
  await boot(page);
  const tabId = await openFile(
    page,
    "/tmp/qa/sample.docx",
    "Word 文档",
    "mock-docx",
  );
  await attachHandle(page, tabId, "/tmp/qa/sample.docx");
  await openSidebar(page);
  await ask(page, "workspace_search 查一下相关文档");

  const reply = await lastReply(page);
  expect(reply?.toolErrors?.[0]?.tool).toBe("workspace_search");
  expect(reply?.toolErrors?.[0]?.kind).toBe("tool");
  const lastMessage = page
    .locator("[data-ai-message][data-role='assistant']")
    .last();
  await expect(lastMessage).toContainText("未知工具 workspace_search");
  const searchCalls = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_search_calls__: number }
      ).__biaoyue_search_calls__,
  );
  expect(searchCalls).toBe(0);
  await shot(page, "04-workspace-search-unknown");
});
