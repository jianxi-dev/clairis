// browser-agent（票 1.2）：当前页签默认可见 + 显式附加 ≤5 + browser_tabs 工具作用域。
// 真实 WKWebView 文本提取归后续票与真机验收；这里用 tauri mock 桥驱动 UI 与回合参数。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const ART = path.join(process.cwd(), ".artifacts/3018");
const ART_3019 = path.join(process.cwd(), ".artifacts/3019");
const ART_3020 = path.join(process.cwd(), ".artifacts/3020");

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

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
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
  await page.click('[data-testid="pane-toggle-right"]');
  await page.waitForSelector("[data-agent-sidebar]");
  await page.waitForSelector("[data-agent-chips]");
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
