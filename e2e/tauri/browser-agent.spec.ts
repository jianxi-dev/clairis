// browser-agent（票 1.2）：当前页签默认可见 + 显式附加 ≤5 + browser_tabs 工具作用域。
// 真实 WKWebView 文本提取归后续票与真机验收；这里用 tauri mock 桥驱动 UI 与回合参数。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const ART = path.join(process.cwd(), ".artifacts/3018");
const ART_3019 = path.join(process.cwd(), ".artifacts/3019");
const ART_3020 = path.join(process.cwd(), ".artifacts/3020");
const ART_3021 = path.join(process.cwd(), ".artifacts/3021");
const ART_3022 = path.join(process.cwd(), ".artifacts/3022");
const ART_3023 = path.join(process.cwd(), ".artifacts/3023");
const ART_3025 = path.join(process.cwd(), ".artifacts/3025");

function shot(page: Page, name: string) {
  mkdirSync(ART, { recursive: true });
  return page.screenshot({ path: path.join(ART, `${name}.png`) });
}

function shot3019(page: Page, name: string) {
  mkdirSync(ART_3019, { recursive: true });
  return page.screenshot({ path: path.join(ART_3019, `${name}.png`) });
}

function shot3020(page: Page, name: string) {
  mkdirSync(ART_3020, { recursive: true });
  return page.screenshot({ path: path.join(ART_3020, `${name}.png`) });
}

function shot3021(page: Page, name: string) {
  mkdirSync(ART_3021, { recursive: true });
  return page.screenshot({ path: path.join(ART_3021, `${name}.png`) });
}

function shot3022(page: Page, name: string) {
  mkdirSync(ART_3022, { recursive: true });
  return page.screenshot({ path: path.join(ART_3022, `${name}.png`) });
}

function shot3023(page: Page, name: string) {
  mkdirSync(ART_3023, { recursive: true });
  return page.screenshot({ path: path.join(ART_3023, `${name}.png`) });
}

function shot3025(page: Page, name: string) {
  mkdirSync(ART_3025, { recursive: true });
  return page.screenshot({ path: path.join(ART_3025, `${name}.png`) });
}

// 计算样式可见性：存在 ≠ 可见（display:none / visibility:hidden / 零尺寸都算不可见）。
async function isComputedVisible(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    const cs = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return (
      cs.display !== "none" &&
      cs.visibility !== "hidden" &&
      rect.width > 0 &&
      rect.height > 0
    );
  }, selector);
}

async function aiEvidenceCards(
  page: Page,
): Promise<Array<{ evidenceId: string; url: string }>> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_ai_store__: {
        getState: () => {
          evidenceCards: Array<{ evidenceId: string; url?: string }>;
        };
      };
    };
    return w.__biaoyue_ai_store__
      .getState()
      .evidenceCards.map((c) => ({ evidenceId: c.evidenceId, url: c.url ?? "" }));
  });
}

async function lastAgentEvidence(
  page: Page,
): Promise<Array<{ evidenceId: string; sourceRef: { docKey?: string } }>> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_agent_calls__: Array<{
        evidence?: Array<{ evidenceId: string; sourceRef: { docKey?: string } }>;
      }>;
    };
    const calls = w.__biaoyue_agent_calls__ ?? [];
    return calls[calls.length - 1]?.evidence ?? [];
  });
}

async function activeTabInfo(
  page: Page,
): Promise<{ id: string; kind: string; url: string } | null> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => {
          activeTabId: string | null;
          tabs: Record<
            string,
            { id: string; fileKind: string; browserState?: { url?: string } }
          >;
        };
      };
    };
    const s = w.__biaoyue_store__.getState();
    const t = s.activeTabId ? s.tabs[s.activeTabId] : null;
    return t
      ? { id: t.id, kind: t.fileKind, url: t.browserState?.url ?? "" }
      : null;
  });
}

async function browserFindCalls(
  page: Page,
  tabId: string,
  action: string,
): Promise<Array<{ tabId: string; action: string; arg: string }>> {
  return page.evaluate(
    ([id, act]) => {
      const w = window as unknown as {
        __biaoyue_browser_find_calls__?: Array<{
          tabId: string;
          action: string;
          arg: string;
        }>;
      };
      return (w.__biaoyue_browser_find_calls__ ?? []).filter(
        (c) => c.tabId === id && c.action === act,
      );
    },
    [tabId, action],
  );
}

async function emitSelection(
  page: Page,
  tabId: string,
  payload: unknown,
): Promise<void> {
  await page.evaluate(
    ([id, p]) => {
      (
        window as unknown as {
          __mock_emit__: (event: string, payload: unknown) => void;
        }
      ).__mock_emit__("browser://bridge", {
        tabId: id,
        type: "selection",
        payload: p,
      });
    },
    [tabId, payload],
  );
}

async function mockEvidenceCards(
  page: Page,
): Promise<Record<string, unknown>[]> {
  return page.evaluate(() => {
    const raw = localStorage.getItem("biaoyue.mock.evidence");
    const map = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    return Object.values(map);
  });
}

async function lastBrowserRead(
  page: Page,
): Promise<{ tabId: string; mode: string } | null> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_browser_read_last__?: { tabId: string; mode: string };
    };
    return w.__biaoyue_browser_read_last__ ?? null;
  });
}

async function setWorkspaceScene(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
      __biaoyue_editor_store__: {
        getState: () => { setConfig: (patch: Record<string, unknown>) => void };
      };
    };
    w.__biaoyue_store__.getState().setScene("workspace");
    w.__biaoyue_editor_store__.getState().setConfig({ aiConfirmDensity: "never" });
  });
}

// 打开右侧 Agent 边栏（幂等）：reload 后场景回到 portal，需先切 workspace 再开边栏。
async function openSidebar(page: Page) {
  await setWorkspaceScene(page);
  if ((await page.locator("[data-agent-sidebar]").count()) === 0) {
    await page.click('[data-testid="pane-toggle-right"]');
  }
  await page.waitForSelector("[data-agent-sidebar]");
  await page.waitForSelector("[data-agent-chips]");
}

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSidebar(page);
}

async function createBrowserTabs(
  page: Page,
  urls: string[],
): Promise<string[]> {
  return page.evaluate((list) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { newBrowserTab: (url?: string) => string };
      };
    };
    const store = w.__biaoyue_store__.getState();
    return list.map((url) => store.newBrowserTab(url));
  }, urls);
}

function tabUrls(count: number): string[] {
  return Array.from({ length: count }, (_, i) => `https://p${i}.example/`);
}

async function agentCallCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as { __biaoyue_agent_calls__?: unknown[] };
    return (w.__biaoyue_agent_calls__ ?? []).length;
  });
}

async function submitTurn(page: Page, text: string): Promise<void> {
  const before = await agentCallCount(page);
  const input = page.locator("[data-agent-sidebar] [data-ai-input]");
  await input.fill(text);
  await input.press("Enter");
  const confirm = page.locator("[data-ai-confirm-ok]");
  try {
    await confirm.waitFor({ state: "visible", timeout: 700 });
    await confirm.click();
  } catch {
    // 非首次同类提交直接进入回合，无确认卡。
  }
  await expect.poll(() => agentCallCount(page)).toBeGreaterThan(before);
}

async function lastBrowserTabsResult(
  page: Page,
): Promise<Array<{ tabId: string; title: string; url: string; attached: boolean }>> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_browser_tabs_last__?: Array<{
        tabId: string;
        title: string;
        url: string;
        attached: boolean;
      }>;
    };
    return w.__biaoyue_browser_tabs_last__ ?? [];
  });
}

function chips(page: Page) {
  return page.locator('[data-agent-chip="browser-tab"]');
}

function attachedChips(page: Page) {
  return page.locator(
    '[data-agent-chip="browser-tab"][data-browser-tab-attached="true"]',
  );
}

test("默认只显示当前页签；附加 2 个后 chips=3；取消后残留=0 且 browser_tabs 不再返回", async ({
  page,
}) => {
  await boot(page);
  const [t0, t1, t2] = await createBrowserTabs(page, tabUrls(3));
  await expect(chips(page)).toHaveCount(1);
  await expect(attachedChips(page)).toHaveCount(0);
  await expect(chips(page).first()).toContainText("p2.example");
  await shot(page, "01-current-only");

  await submitTurn(page, "browser_tabs");
  const baseline = await lastBrowserTabsResult(page);
  expect(baseline).toHaveLength(1);
  expect(baseline[0].tabId).toBe(t2);
  expect(baseline[0].attached).toBe(false);

  await page.click("[data-browser-tab-attach-toggle]");
  await page.waitForSelector("[data-browser-tab-attach-list]");
  await page.click(`[data-browser-tab-attach="${t0}"]`);
  await page.click(`[data-browser-tab-attach="${t1}"]`);
  await expect(chips(page)).toHaveCount(3);
  await expect(attachedChips(page)).toHaveCount(2);
  await expect(chips(page).filter({ hasText: "p2.example" })).toHaveCount(1);
  await shot(page, "02-attached-two");

  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("__mock_config") ?? ""))
    .toContain("p2.example");
  const configBefore = await page.evaluate(() =>
    localStorage.getItem("__mock_config"),
  );
  const indexWritesBefore = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_index_writes__?: number;
      __biaoyue_index_write_calls__?: unknown[];
    };
    return (w.__biaoyue_index_writes__ ?? 0) +
      (w.__biaoyue_index_write_calls__ ?? []).length;
  });

  await submitTurn(page, "browser_tabs");
  const attachedResult = await lastBrowserTabsResult(page);
  expect(attachedResult).toHaveLength(3);
  expect(attachedResult.map((t) => t.tabId)).toEqual([t2, t0, t1]);
  expect(attachedResult.filter((t) => t.attached).map((t) => t.tabId)).toEqual([
    t0,
    t1,
  ]);
  const lastArgs = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_agent_calls__: Array<Record<string, unknown>>;
    };
    return w.__biaoyue_agent_calls__[w.__biaoyue_agent_calls__.length - 1];
  });
  expect(lastArgs.attachedBrowserTabIds).toEqual([t0, t1]);
  expect(lastArgs.activeBrowserTabId).toBe(t2);

  await page.click(`[data-browser-tab-detach="${t0}"]`);
  await expect(chips(page)).toHaveCount(2);
  await expect(attachedChips(page)).toHaveCount(1);

  await submitTurn(page, "browser_tabs");
  const detachedResult = await lastBrowserTabsResult(page);
  expect(detachedResult.map((t) => t.tabId)).toEqual([t2, t1]);
  expect(JSON.stringify(detachedResult).split(t0).length - 1).toBe(0);

  await page.click(`[data-browser-tab-detach="${t1}"]`);
  await expect(chips(page)).toHaveCount(1);
  await expect(attachedChips(page)).toHaveCount(0);
  await expect(
    page.locator('[data-agent-chip="browser-tab"][data-browser-tab-attached="true"]'),
  ).toHaveCount(0);
  await shot(page, "04-detached-clean");

  const configAfter = await page.evaluate(() =>
    localStorage.getItem("__mock_config"),
  );
  const indexWritesAfter = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_index_writes__?: number;
      __biaoyue_index_write_calls__?: unknown[];
    };
    return (w.__biaoyue_index_writes__ ?? 0) +
      (w.__biaoyue_index_write_calls__ ?? []).length;
  });
  expect(configAfter).toBe(configBefore);
  expect(indexWritesAfter).toBe(indexWritesBefore);
});

test("已附加 5 个时第 6 个被拒：提示 1 条、已附加保持 5、chip 总数不变", async ({
  page,
}) => {
  await boot(page);
  const ids = await createBrowserTabs(page, tabUrls(7));
  const activeId = ids[6];
  const candidates = ids.slice(0, 6);
  await expect(chips(page)).toHaveCount(1);

  await page.click("[data-browser-tab-attach-toggle]");
  for (let i = 0; i < 5; i += 1) {
    await page.click(`[data-browser-tab-attach="${candidates[i]}"]`);
  }
  await expect(chips(page)).toHaveCount(6);
  await expect(attachedChips(page)).toHaveCount(5);
  await expect(page.locator("[data-browser-tab-attach-hint]")).toHaveCount(0);

  await page.click(`[data-browser-tab-attach="${candidates[5]}"]`);
  await expect(chips(page)).toHaveCount(6);
  await expect(attachedChips(page)).toHaveCount(5);
  const hint = page.locator("[data-browser-tab-attach-hint]");
  await expect(hint).toHaveCount(1);
  await expect(hint).toContainText("最多附加 5 个浏览器页签");
  await shot(page, "03-attach-limit-hint");
  const attachedState = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_ai_store__: {
        getState: () => { attachedBrowserTabIds: string[] };
      };
    };
    return w.__biaoyue_ai_store__.getState().attachedBrowserTabIds;
  });
  expect(attachedState).toHaveLength(5);

  await submitTurn(page, "browser_tabs");
  const result = await lastBrowserTabsResult(page);
  expect(result).toHaveLength(6);
  expect(result[0].tabId).toBe(activeId);
  expect(JSON.stringify(result).split(candidates[5]).length - 1).toBe(0);
});

test("切换页签后 chips = 当前 + 已附加（不含未附加）；关闭已附加页签无残留", async ({
  page,
}) => {
  await boot(page);
  const [t0, t1, t2] = await createBrowserTabs(page, tabUrls(3));
  await page.click("[data-browser-tab-attach-toggle]");
  await page.click(`[data-browser-tab-attach="${t0}"]`);
  await expect(chips(page)).toHaveCount(2);
  await expect(chips(page).filter({ hasText: "p2.example" })).toHaveCount(1);
  await expect(chips(page).filter({ hasText: "p0.example" })).toHaveCount(1);

  await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { switchTab: (id: string) => void };
      };
    };
    w.__biaoyue_store__.getState().switchTab(id);
  }, t1);
  await expect(chips(page)).toHaveCount(2);
  await expect(chips(page).filter({ hasText: "p1.example" })).toHaveCount(1);
  await expect(chips(page).filter({ hasText: "p0.example" })).toHaveCount(1);
  await expect(chips(page).filter({ hasText: "p2.example" })).toHaveCount(0);

  await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { closeTab: (id: string) => void };
      };
    };
    w.__biaoyue_store__.getState().closeTab(id);
  }, t0);
  await expect(chips(page)).toHaveCount(1);
  await expect(attachedChips(page)).toHaveCount(0);
  await expect(chips(page).filter({ hasText: "p0.example" })).toHaveCount(0);
  await expect(chips(page).filter({ hasText: "p1.example" })).toHaveCount(1);

  await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { switchTab: (id: string) => void };
      };
    };
    w.__biaoyue_store__.getState().switchTab(id);
  }, t2);
  await expect(chips(page)).toHaveCount(1);
  await expect(chips(page).filter({ hasText: "p2.example" })).toHaveCount(1);
});

test("browser_read 正文/选区提取：引用 chip 渲染 + sourceRef 网页口径 + 关闭无残留", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  await boot(page);
  const [t0, t1] = await createBrowserTabs(page, tabUrls(2));
  const activeId = t1;
  await expect(chips(page)).toHaveCount(1);
  await shot3019(page, "01-before-read");

  await submitTurn(page, "browser_read 总结当前页");
  const pageRead = await lastBrowserRead(page);
  expect(pageRead).not.toBeNull();
  expect(pageRead?.tabId).toBe(activeId);
  expect(pageRead?.mode).toBe("page");

  const chip = page.locator('[data-citation-chip="ev-1"]');
  await expect(chip.first()).toBeVisible();
  await expect(chip.first()).toHaveAttribute("data-citation-source-id", "web");
  await expect(chip.first()).toHaveAttribute("title", /p1\.example/);
  const answer = page.locator('[data-ai-message][data-role="assistant"]').last();
  await expect(answer).toContainText("基于当前网页的回答");
  await shot3019(page, "02-read-answer-citation");

  await submitTurn(page, "读取当前页选区并总结");
  const selectionRead = await lastBrowserRead(page);
  expect(selectionRead?.mode).toBe("selection");
  await expect(page.locator("[data-citation-chip]")).toHaveCount(2);
  await shot3019(page, "03-selection-read-answer");

  await page.evaluate((ids: string[]) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { closeTab: (id: string) => void };
      };
    };
    const store = w.__biaoyue_store__.getState();
    ids.forEach((id) => store.closeTab(id));
  }, [t0, t1]);
  await expect(chips(page)).toHaveCount(0);
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
  await shot3019(page, "04-after-close-no-residual");

  expect(errors).toEqual([]);
});

test("页面选区证据卡：入口可见 → 保存落卡（url/extraction/docKey/哈希）→ 引用块与过滤 → 清空/切签/关签无残留", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  await boot(page);
  const [t0, t1] = await createBrowserTabs(page, tabUrls(2));
  const activeId = t1;
  await expect(page.getByTestId("browser-toolbar")).toBeVisible();
  await expect(page.locator("[data-evidence-list]")).toHaveCount(1);
  await expect(page.locator("[data-evidence-card]")).toHaveCount(0);

  const selectionPayload = {
    text: "页面选中的证据文本",
    rect: { x: 40, y: 60, w: 120, h: 18 },
    title: "p0.example",
    url: "https://p0.example/article#frag",
  };
  await emitSelection(page, activeId, selectionPayload);

  const saveBtn = page.locator("[data-browser-evidence-save]");
  await expect(saveBtn).toHaveCount(1);
  await expect(saveBtn).toBeVisible();
  await expect(saveBtn).toContainText("存为证据卡");
  await shot3020(page, "01-selection-save-visible");

  const configBefore = await page.evaluate(() =>
    localStorage.getItem("__mock_config"),
  );
  const indexBefore = await page.evaluate(() => {
    const w = window as unknown as { __biaoyue_index_writes__?: number };
    return w.__biaoyue_index_writes__ ?? 0;
  });

  await saveBtn.click();
  await expect(saveBtn).toHaveCount(0);
  await expect(page.locator("[data-evidence-card]")).toHaveCount(1);
  await shot3020(page, "02-evidence-card-saved");

  const saved = await mockEvidenceCards(page);
  expect(saved).toHaveLength(1);
  const card = saved[0] as {
    url?: string;
    extraction?: string;
    text?: string;
    revision?: string;
    sourceRef?: {
      kind?: string;
      docKey?: string;
      sourceId?: string;
      locator?: { unitId?: string };
      quote?: string;
      revision?: string;
    };
  };
  expect(card.url).toBe("https://p0.example/article#frag");
  expect(card.extraction).toBe("selection");
  expect(card.text).toBe("页面选中的证据文本");
  expect(card.revision).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect(card.sourceRef?.kind).toBe("web");
  expect(card.sourceRef?.docKey).toBe("web:https://p0.example/article");
  expect(card.sourceRef?.sourceId).toBe("web");
  expect(card.sourceRef?.title).toBe("p0.example");
  expect(card.sourceRef?.locator?.unitId).toBe("sel");
  expect(card.sourceRef?.revision).toMatch(/^sha256:[0-9a-f]{64}$/);
  expect(card.sourceRef?.quote).toBe("页面选中的证据文本");

  const quote = page.locator("[data-evidence-quote]");
  await expect(quote).toHaveCount(1);
  await expect(quote).toContainText(">");
  await expect(quote).toContainText("https://p0.example/article#frag");

  const filter = page.locator("[data-evidence-filter]");
  await filter.fill("不存在的关键字");
  await expect(page.locator("[data-evidence-empty]")).toHaveCount(1);
  await expect(page.locator("[data-evidence-card]")).toHaveCount(0);
  await filter.fill("证据文本");
  await expect(page.locator("[data-evidence-card]")).toHaveCount(1);
  await filter.fill("");
  await expect(page.locator("[data-evidence-card]")).toHaveCount(1);
  await shot3020(page, "03-evidence-filtered");

  await emitSelection(page, activeId, {
    text: "",
    rect: null,
    title: "p0.example",
    url: "https://p0.example/",
  });
  await expect(saveBtn).toHaveCount(0);
  await expect(page.locator("[data-browser-evidence-save]")).toHaveCount(0);

  await emitSelection(page, activeId, selectionPayload);
  await expect(saveBtn).toHaveCount(1);
  await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { switchTab: (id: string) => void } };
    };
    w.__biaoyue_store__.getState().switchTab(id);
  }, t0);
  await expect(saveBtn).toHaveCount(0);
  await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { switchTab: (id: string) => void } };
    };
    w.__biaoyue_store__.getState().switchTab(id);
  }, activeId);
  await expect(saveBtn).toHaveCount(0);

  await emitSelection(page, activeId, selectionPayload);
  await expect(saveBtn).toHaveCount(1);
  await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { closeTab: (id: string) => void } };
    };
    w.__biaoyue_store__.getState().closeTab(id);
  }, activeId);
  await expect(saveBtn).toHaveCount(0);
  await expect(page.locator("[data-browser-evidence-save]")).toHaveCount(0);
  await shot3020(page, "04-after-selection-cleared");

  const configAfter = await page.evaluate(() =>
    localStorage.getItem("__mock_config"),
  );
  const indexAfter = await page.evaluate(() => {
    const w = window as unknown as { __biaoyue_index_writes__?: number };
    return w.__biaoyue_index_writes__ ?? 0;
  });
  expect(configAfter).toBe(configBefore);
  expect(indexAfter).toBe(indexBefore);

  expect(errors).toEqual([]);
});

test("已存证据卡进入证据包 + 网页引用 chip 激活/新建页签 + 无效锚点提示关闭无残留（票 2.3）", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  await boot(page);
  const indexBefore = await page.evaluate(() => {
    const w = window as unknown as { __biaoyue_index_writes__?: number };
    return w.__biaoyue_index_writes__ ?? 0;
  });

  const [t0] = await createBrowserTabs(page, ["https://p0.example/article"]);
  await emitSelection(page, t0, {
    text: "页面选中的证据文本",
    rect: { x: 10, y: 20, w: 120, h: 18 },
    title: "p0.example",
    url: "https://p0.example/article#frag",
  });
  await page.locator("[data-browser-evidence-save]").click();
  await expect.poll(() => aiEvidenceCards(page).then((c) => c.length)).toBe(1);

  // 切到新页签后再存第二张卡（URL 未打开，用于「无同 URL 页签」用例）。
  const [t1] = await createBrowserTabs(page, ["https://p1.example/"]);
  await emitSelection(page, t1, {
    text: "第二篇选中文本",
    rect: { x: 30, y: 40, w: 90, h: 18 },
    title: "p9.example",
    url: "https://p9.example/new",
  });
  await page.locator("[data-browser-evidence-save]").click();
  await expect.poll(() => aiEvidenceCards(page).then((c) => c.length)).toBe(2);

  const cards = await aiEvidenceCards(page);
  const cardP0 = cards.find((c) => c.url === "https://p0.example/article#frag");
  const cardP9 = cards.find((c) => c.url === "https://p9.example/new");
  expect(cardP0).toBeTruthy();
  expect(cardP9).toBeTruthy();
  const evP0 = cardP0 as { evidenceId: string; url: string };
  const evP9 = cardP9 as { evidenceId: string; url: string };

  // 回合本身不得写配置（建签由用户动作触发，不在本断言范围）。
  const configBefore = await page.evaluate(() =>
    localStorage.getItem("__mock_config"),
  );

  // A-5.1：已存卡 evidenceId 进入提交证据包，回答 citations 含该 id。
  await submitTurn(page, "引用已存证据");
  const evidence = await lastAgentEvidence(page);
  const evidenceIds = evidence.map((u) => u.evidenceId);
  expect(evidenceIds).toContain(evP0.evidenceId);
  expect(evidenceIds).toContain(evP9.evidenceId);
  const configAfterTurn = await page.evaluate(() =>
    localStorage.getItem("__mock_config"),
  );
  expect(configAfterTurn).toBe(configBefore);
  await shot3021(page, "01-evidence-pack-submitted");

  const chipP0 = page.locator(`[data-citation-chip="${evP0.evidenceId}"]`);
  const chipP9 = page.locator(`[data-citation-chip="${evP9.evidenceId}"]`);
  await expect(chipP0.first()).toBeVisible();
  await expect(chipP9.first()).toBeVisible();
  await expect(chipP0.first()).toHaveAttribute("data-citation-source-id", "web");
  await shot3021(page, "02-citation-chip-visible");

  // A-5.2：点击 p0 引用 chip → 激活既有同 URL 页签 t0 + 提取查找引述。
  expect(await activeTabInfo(page)).toMatchObject({ id: t1 });
  await chipP0.first().click();
  await expect
    .poll(() => activeTabInfo(page).then((i) => i?.id))
    .toBe(t0);
  await expect
    .poll(() => browserFindCalls(page, t0, "find").then((c) => c.length))
    .toBeGreaterThan(0);
  const p0Find = await browserFindCalls(page, t0, "find");
  expect(p0Find[0].arg).toContain("页面选中的证据文本");
  // 等待 goto（locate 最后一步）完成，避免 locatingRef 互斥吞掉下一次 chip 点击。
  await expect
    .poll(() => browserFindCalls(page, t0, "goto").then((c) => c.length))
    .toBeGreaterThan(0);
  await shot3021(page, "03-web-tab-activated");

  // A-5.2：无同 URL 页签 → 新建 1 个浏览器页签并加载目标地址、激活。
  const tabsBefore = await page.evaluate(() =>
    Object.keys(
      (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => { tabs: Record<string, unknown> };
          };
        }
      ).__biaoyue_store__.getState().tabs,
    ).length,
  );
  await chipP9.first().click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.keys(
          (
            window as unknown as {
              __biaoyue_store__: {
                getState: () => { tabs: Record<string, unknown> };
              };
            }
          ).__biaoyue_store__.getState().tabs,
        ).length,
      ),
    )
    .toBe(tabsBefore + 1);
  await expect.poll(() => activeTabInfo(page).then((i) => i?.url)).toBe(
    "https://p9.example/new",
  );

  // A-5.3：无效网页锚点 → 提示 1 条，不静默；关闭后无残留。
  await submitTurn(page, "无效引用");
  const badChip = page.locator('[data-citation-chip="ev-bad"]');
  await expect(badChip.first()).toBeVisible();
  await badChip.first().click();
  const notice = page.locator("[data-citation-notice]");
  await expect(notice).toHaveCount(1);
  await page.locator("[data-citation-notice-close]").click();
  await expect(notice).toHaveCount(0);
  await shot3021(page, "04-citation-notice-closed");

  const indexAfter = await page.evaluate(() => {
    const w = window as unknown as { __biaoyue_index_writes__?: number };
    return w.__biaoyue_index_writes__ ?? 0;
  });
  expect(indexAfter).toBe(indexBefore);

  expect(errors).toEqual([]);
});

test("浏览器任务面板：创建/步骤展开/取消/关闭无残留（票 3.1）", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  await boot(page);
  const [t0] = await createBrowserTabs(page, ["https://p0.example/article"]);
  await expect(chips(page)).toHaveCount(1);

  // 空态：无任务时面板显示空态文案 1 条。
  const panel = page.locator("[data-browser-task-panel]");
  await expect(panel).toHaveCount(1);
  await expect(page.locator("[data-browser-task-empty]")).toHaveCount(1);

  // A-6.1 / A-6.2：browser_read → 任务创建（done）+ 步骤 = 调用次数。
  await submitTurn(page, "browser_read 总结当前页");
  const item = page.locator("[data-browser-task-item]");
  await expect(item).toHaveCount(1);
  await expect(item.first()).toHaveAttribute("data-browser-task-status", "done");
  await expect(item.first()).toContainText("已完成");
  await shot3022(page, "01-task-created");

  // 展开步骤日志：步骤元素 ≥1 且工具为 browser_read。
  await page.locator("[data-browser-task-toggle]").first().click();
  const steps = page.locator("[data-browser-task-steps]");
  await expect(steps).toHaveCount(1);
  const stepEls = page.locator("[data-browser-task-step]");
  await expect(stepEls.first()).toHaveAttribute(
    "data-browser-task-step-tool",
    "browser_read",
  );
  await expect(stepEls).toHaveCount(1);
  await shot3022(page, "02-steps-expanded");

  // 无自动重放按钮（A-6.4）。
  expect(
    await panel.getByRole("button", { name: /重放|重试|Replay|重新运行/ }).count(),
  ).toBe(0);

  // A-6.3：运行中任务 → 取消 → status cancelled。
  await submitTurn(page, "browser_read 进行中");
  await expect(page.locator('[data-browser-task-status="running"]')).toHaveCount(
    1,
  );
  const cancelBtn = page.locator("[data-browser-task-cancel]");
  await expect(cancelBtn).toHaveCount(1);
  await cancelBtn.click();
  await expect(
    page.locator('[data-browser-task-status="cancelled"]'),
  ).toHaveCount(1);
  // 取消后步骤仍可展开。
  const cancelledItem = page.locator('[data-browser-task-status="cancelled"]');
  await expect(cancelledItem).toContainText("已取消");
  await cancelledItem.locator("[data-browser-task-toggle]").click();
  await expect(
    cancelledItem.locator("[data-browser-task-step]"),
  ).toHaveCount(1);
  await shot3022(page, "03-task-cancelled");

  // 关闭边栏 → 面板节点 0 残留；重开 → 任务仍在。
  await page.click("[data-agent-sidebar-close]");
  await expect(panel).toHaveCount(0);
  await shot3022(page, "04-panel-closed-no-residual");
  await page.click('[data-testid="pane-toggle-right"]');
  await expect(panel).toHaveCount(1);
  await expect(item).toHaveCount(2);

  // 任务文件落 user-state/browser-tasks/ 的 mock 镜像，不写 index。
  const tasks = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_browser_tasks__?: Array<{ id: string; status: string }>;
    };
    return w.__biaoyue_browser_tasks__ ?? [];
  });
  expect(tasks).toHaveLength(2);
  const indexWrites = await page.evaluate(() => {
    const w = window as unknown as { __biaoyue_index_writes__?: number };
    return w.__biaoyue_index_writes__ ?? 0;
  });
  expect(indexWrites).toBe(0);

  expect(errors).toEqual([]);
});

test("网页↔本地文档只读对照：双来源引用 + 分别定位 + 取消无残留（票 3.2）", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  await boot(page);

  // 打开本地 Markdown 文档并签发只读句柄（当前页签 = 文档）。
  const docPath = "/tmp/cmp/doc.md";
  const docTitle = "doc.md";
  const docContent = `# ${docTitle}\n\n文档对照正文内容。\n`;
  const docTabId = await page.evaluate(
    ([p, c, t]) => {
      const w = window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t: string) => void;
        __biaoyue_store__: { getState: () => { activeTabId: string } };
      };
      w.__biaoyue_openFile__(p, c, t);
      return w.__biaoyue_store__.getState().activeTabId;
    },
    [docPath, docContent, docTitle],
  );
  await page.evaluate(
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
    },
    [docTabId, docPath],
  );

  // 创建浏览器页签并切回文档页签（聚焦文档栏）。
  const [browserTabId] = await createBrowserTabs(page, [
    "https://p1.example/plan",
  ]);
  await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { switchTab: (id: string) => void } };
    };
    w.__biaoyue_store__.getState().switchTab(id);
  }, docTabId);

  await expect(page.locator('[data-agent-chip="doc"]')).toHaveCount(1);
  await page.click("[data-browser-tab-attach-toggle]");
  await page.click(`[data-browser-tab-attach="${browserTabId}"]`);
  await expect(attachedChips(page)).toHaveCount(1);
  await expect(chips(page).filter({ hasText: "p1.example" })).toHaveCount(1);
  await shot3023(page, "01-browser-and-doc-side-by-side");

  const docContentBefore = await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { tabs: Record<string, { content: string }> };
      };
    };
    return w.__biaoyue_store__.getState().tabs[id]?.content ?? "";
  }, docTabId);
  const saveCallsBefore = await page.evaluate(
    () => (window as unknown as { __save_calls__?: unknown[] }).__save_calls__?.length ?? 0,
  );

  await submitTurn(page, "对照当前网页和当前文档");

  const lastArgs = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_agent_calls__: Array<Record<string, unknown>>;
    };
    const calls = w.__biaoyue_agent_calls__ ?? [];
    return calls[calls.length - 1];
  });
  expect(typeof lastArgs.handleId).toBe("string");
  expect(String(lastArgs.handleId).length).toBeGreaterThan(0);
  expect(lastArgs.attachedBrowserTabIds).toContain(browserTabId);
  expect(Array.isArray(lastArgs.evidence) && lastArgs.evidence.length > 0).toBe(
    true,
  );

  const compare = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_compare_last__?: { web: unknown; doc: unknown };
    };
    return w.__biaoyue_compare_last__ ?? null;
  });
  expect(compare).not.toBeNull();

  const webChip = page.locator('[data-citation-chip="ev-web-1"]');
  const docChip = page.locator('[data-citation-chip="ev-doc-1"]');
  await expect(webChip.first()).toBeVisible();
  await expect(docChip.first()).toBeVisible();
  await expect(webChip.first()).toHaveAttribute("data-citation-source-id", "web");
  await expect(docChip.first()).toHaveAttribute(
    "data-citation-source-id",
    "local-doc",
  );
  const answer = page
    .locator('[data-ai-message][data-role="assistant"]')
    .last();
  await expect(answer).toContainText("对照结论");
  await shot3023(page, "02-dual-source-citations");

  // A-7.2：无动作工具。
  const lastReply = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_agent_replies__: Array<{ toolCalls?: Array<{ name: string }> }>;
    };
    const replies = w.__biaoyue_agent_replies__ ?? [];
    return replies[replies.length - 1] ?? null;
  });
  const actionTools = [
    "browser_action",
    "click",
    "type",
    "download",
    "navigate",
    "scroll",
    "find",
    "press",
    "fill",
    "hover",
    "goto",
  ];
  const toolNames = (lastReply?.toolCalls ?? []).map((c) => c.name);
  expect(toolNames.filter((n) => actionTools.includes(n))).toEqual([]);

  // A-5.2 / A-7.1：点击网页引用 chip → 激活浏览器页签。
  await webChip.first().click();
  await expect
    .poll(() => activeTabInfo(page).then((i) => i?.id))
    .toBe(browserTabId);
  await expect
    .poll(() =>
      browserFindCalls(page, browserTabId, "find").then((c) => c.length),
    )
    .toBeGreaterThan(0);
  await expect
    .poll(() =>
      browserFindCalls(page, browserTabId, "goto").then((c) => c.length),
    )
    .toBeGreaterThan(0);
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);

  // A-5.2 / A-7.1：点击文档引用 chip → 回到文档页签并定位标题节点。
  await docChip.first().click();
  await expect
    .poll(() => activeTabInfo(page).then((i) => i?.id))
    .toBe(docTabId);
  await expect(
    page.locator(`.preview-content h1:has-text("${docTitle}")`).first(),
  ).toBeVisible();
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
  await shot3023(page, "03-citation-located");

  // A-7.2：只读对照不改源文件。
  const docContentAfter = await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { tabs: Record<string, { content: string }> };
      };
    };
    return w.__biaoyue_store__.getState().tabs[id]?.content ?? "";
  }, docTabId);
  const saveCallsAfter = await page.evaluate(
    () => (window as unknown as { __save_calls__?: unknown[] }).__save_calls__?.length ?? 0,
  );
  expect(docContentAfter).toBe(docContentBefore);
  expect(saveCallsAfter).toBe(saveCallsBefore);

  // 取消对照会话：进度消失、无提示残留、对照回合不新增引用 chip、边栏仍可用。
  const chipsBeforeCancel = await page.locator("[data-citation-chip]").count();
  await submitTurn(page, "对照取消");
  await expect(page.locator("[data-agent-progress]")).toBeVisible();
  await page.locator('[data-testid="agent-cancel"]').click();
  await expect(page.locator("[data-agent-progress]")).toHaveCount(0);
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
  expect(await page.locator("[data-citation-chip]").count()).toBe(
    chipsBeforeCancel,
  );
  const cancelledText = await page
    .locator('[data-ai-message][data-role="assistant"]')
    .last()
    .innerText();
  expect(cancelledText).not.toContain("kind");
  expect(cancelledText).not.toContain("turnId");
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  await expect(page.locator("[data-ai-input]")).toBeEnabled();
  await shot3023(page, "04-cancelled-clean");

  expect(errors).toEqual([]);
});

// 票 4.1：一条端到端链路覆盖 打开 / 选区或正文提取 / 证据卡或引用 / 取消或关闭 四态，
// 断言落在文本、计算样式、选择器计数与调用次数；截图落 .artifacts/3025/ 供状态覆盖矩阵。
test("全链四态：打开空态 → 选区提取 → 证据卡/引用 → 取消/关闭无残留（票 4.1）", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  // ── 态 1：打开（空态可见，无数据）──
  await boot(page);
  const [t0] = await createBrowserTabs(page, ["https://p0.example/article"]);
  await expect(page.locator('[data-evidence-list][data-empty="true"]')).toHaveCount(
    1,
  );
  await expect(page.locator("[data-browser-task-empty]")).toHaveCount(1);
  expect(
    await isComputedVisible(page, '[data-evidence-list][data-empty="true"]'),
  ).toBe(true);
  expect(await isComputedVisible(page, "[data-browser-task-empty]")).toBe(true);
  await expect(page.locator("[data-evidence-card]")).toHaveCount(0);
  await shot3025(page, "01-open-empty");

  // ── 态 2：选区提取（证据按钮可见 → 保存 → 正文引用 chip）──
  const selectionPayload = {
    text: "页面选中的证据文本",
    rect: { x: 40, y: 60, w: 120, h: 18 },
    title: "p0.example",
    url: "https://p0.example/article#frag",
  };
  await emitSelection(page, t0, selectionPayload);
  const saveBtn = page.locator("[data-browser-evidence-save]");
  await expect(saveBtn).toBeVisible();
  expect(
    await isComputedVisible(page, "[data-browser-evidence-save]"),
  ).toBe(true);
  await saveBtn.click();
  await expect(page.locator("[data-evidence-card]")).toHaveCount(1);

  await submitTurn(page, "browser_read 总结当前页");
  const chip = page.locator("[data-citation-chip]");
  await expect(chip.first()).toBeVisible();
  await expect(chip.first()).toHaveAttribute("data-citation-source-id", "web");
  expect(await isComputedVisible(page, "[data-citation-chip]")).toBe(true);
  await shot3025(page, "02-extract-selection");

  // ── 态 3：证据卡 / 引用块 ──
  const quote = page.locator("[data-evidence-quote]");
  await expect(quote).toHaveCount(1);
  await expect(quote).toContainText(">");
  await expect(quote).toContainText("https://p0.example/article#frag");
  await expect(page.locator("[data-evidence-card]")).toContainText(
    "页面选中的证据文本",
  );
  await shot3025(page, "03-evidence-citation");

  // ── 态 4：取消 / 关闭（空选区 → 取消回合 → 关签 → 关边栏 → 重开会话保留）──
  await emitSelection(page, t0, {
    text: "",
    rect: null,
    title: "p0.example",
    url: "https://p0.example/",
  });
  await expect(page.locator("[data-browser-evidence-save]")).toHaveCount(0);

  const chipsBeforeCancel = await page.locator("[data-citation-chip]").count();
  await submitTurn(page, "对照取消");
  await expect(page.locator("[data-agent-progress]")).toBeVisible();
  await page.locator('[data-testid="agent-cancel"]').click();
  await expect(page.locator("[data-agent-progress]")).toHaveCount(0);
  await expect(page.locator("[data-citation-notice]")).toHaveCount(0);
  expect(await page.locator("[data-citation-chip]").count()).toBe(
    chipsBeforeCancel,
  );

  await page.evaluate((id) => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { closeTab: (id: string) => void } };
    };
    w.__biaoyue_store__.getState().closeTab(id);
  }, t0);
  await expect(chips(page)).toHaveCount(0);
  await expect(page.locator("[data-browser-tab-current]")).toHaveCount(0);

  await page.click("[data-agent-sidebar-close]");
  await expect(page.locator("[data-agent-sidebar]")).toHaveCount(0);
  await expect(page.locator("[data-browser-task-panel]")).toHaveCount(0);
  await shot3025(page, "04-closed-clean");

  await page.click('[data-testid="pane-toggle-right"]');
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  expect(await page.locator("[data-ai-message]").count()).toBeGreaterThan(0);
  await expect(page.locator("[data-ai-input]")).toBeEnabled();

  expect(errors).toEqual([]);
});

// 票 4.1：reload 后证据卡与浏览器任务从 localStorage mock 读回（真实环境落盘 user-state），
// 且加载过程不写 index（__biaoyue_index_writes__ = 0）。
test("reload 后证据卡与浏览器任务保留、index 写入 = 0（票 4.1 持久化）", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));

  await boot(page);
  const indexBefore = await page.evaluate(() => {
    const w = window as unknown as { __biaoyue_index_writes__?: number };
    return w.__biaoyue_index_writes__ ?? 0;
  });
  expect(indexBefore).toBe(0);

  const [t0] = await createBrowserTabs(page, ["https://p1.example/"]);
  await emitSelection(page, t0, {
    text: "reload 保留的证据文本",
    rect: { x: 10, y: 20, w: 90, h: 18 },
    title: "p1.example",
    url: "https://p1.example/#frag",
  });
  await page.locator("[data-browser-evidence-save]").click();
  await expect(page.locator("[data-evidence-card]")).toHaveCount(1);
  await submitTurn(page, "browser_read reload 保留");
  await expect(page.locator("[data-browser-task-item]")).toHaveCount(1);

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openSidebar(page);

  const cards = await page.locator("[data-evidence-card]").count();
  expect(cards).toBeGreaterThanOrEqual(1);
  const tasks = await page.locator("[data-browser-task-item]").count();
  expect(tasks).toBeGreaterThanOrEqual(1);
  expect(
    await isComputedVisible(page, "[data-evidence-card]"),
  ).toBe(true);

  const indexAfter = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_index_writes__?: number;
      __biaoyue_index_write_calls__?: unknown[];
    };
    return (
      (w.__biaoyue_index_writes__ ?? 0) +
      (w.__biaoyue_index_write_calls__ ?? []).length
    );
  });
  expect(indexAfter).toBe(0);

  expect(errors).toEqual([]);
});
