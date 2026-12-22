// browser-agent-actions-6b（票 1.1 起）：浏览器动作层 e2e（tauri mock 桥）。
// 真实 WKWebView 动作执行归真机清单；本文件走 mock 驱动 UI 与回合参数，作防退化守卫。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const ART = path.join(process.cwd(), ".artifacts/3064");

function shot(page: Page, name: string) {
  mkdirSync(ART, { recursive: true });
  return page.screenshot({ path: path.join(ART, `${name}.png`) });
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

async function createBrowserTab(page: Page, url: string): Promise<string> {
  return page.evaluate((u) => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { newBrowserTab: (url?: string) => string };
      };
    };
    return w.__biaoyue_store__.getState().newBrowserTab(u);
  }, url);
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

test("低风险动作 browser_action navigate 免确认执行：地址栏更新 + 任务步骤含 action/url（票 1.1）", async ({
  page,
}) => {
  await boot(page);
  await createBrowserTab(page, "https://p0.example/");
  const address = page.getByTestId("browser-address");
  await expect(address).toBeVisible();
  await expect(address).toHaveValue("p0.example/");
  // 等 browser_open 首屏 finished 事件落完，避免与导航态断言竞态。
  await page.waitForTimeout(150);

  await submitTurn(page, "browser_action navigate https://example.com/next");
  // 地址栏展示去掉协议头；store 中保存完整 URL。
  await expect(address).toHaveValue("example.com/next");
  const tabUrl = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => { tabs: Record<string, { browserState?: { url?: string } }> };
      };
    };
    const tabs = Object.values(w.__biaoyue_store__.getState().tabs);
    return tabs[tabs.length - 1]?.browserState?.url ?? "";
  });
  expect(tabUrl).toBe("https://example.com/next");
  await shot(page, "01-navigate-state");

  const calls = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_browser_action_calls__?: Array<{
        action: string;
        url: string;
        tabId: string;
      }>;
    };
    return w.__biaoyue_browser_action_calls__ ?? [];
  });
  expect(calls.length).toBeGreaterThanOrEqual(1);
  expect(calls[calls.length - 1].action).toBe("navigate");
  expect(calls[calls.length - 1].url).toBe("https://example.com/next");

  const task = await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_browser_tasks__?: Array<{
        steps: Array<{ tool?: string; action?: string; url?: string }>;
      }>;
    };
    const tasks = w.__biaoyue_browser_tasks__ ?? [];
    return tasks.length > 0 ? tasks[tasks.length - 1] : null;
  });
  expect(task).not.toBeNull();
  const actionStep = task!.steps.find((s) => s.tool === "browser_action");
  expect(actionStep).toBeTruthy();
  expect(actionStep!.action).toBe("navigate");
  expect(actionStep!.url).toBe("https://example.com/next");
});

// ── 票 2.2：浏览器动作确认卡（确认 / 拒绝 / Esc / 无残留）──────────────
const ART_3066 = path.join(process.cwd(), ".artifacts/3066");

function shot3066(page: Page, name: string) {
  mkdirSync(ART_3066, { recursive: true });
  return page.screenshot({ path: path.join(ART_3066, `${name}.png`) });
}

async function actionExecs(
  page: Page,
): Promise<Array<{ action: string; decision: string; destination?: string }>> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_browser_action_execs__?: Array<{
        action: string;
        decision: string;
        destination?: string;
      }>;
    };
    return w.__biaoyue_browser_action_execs__ ?? [];
  });
}

async function pendingActions(
  page: Page,
): Promise<Array<{ id: string; action: string; status: string }>> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_browser_pending_actions__?: Array<{
        id: string;
        action: string;
        status: string;
      }>;
    };
    return (w.__biaoyue_browser_pending_actions__ ?? []).map((a) => ({
      id: a.id,
      action: a.action,
      status: a.status,
    }));
  });
}

test("确认卡展示目标字段并确认后执行：卡片移除 + 执行次数 1（票 2.2）", async ({
  page,
}) => {
  await boot(page);
  await createBrowserTab(page, "https://p0.example/");
  await submitTurn(page, "browser_action click");

  const cards = page.locator("[data-browser-confirm-card]");
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAttribute("data-browser-confirm-action", "click");
  await expect(page.locator("[data-browser-confirm-selector]")).toHaveText("#buy");
  await expect(page.locator("[data-browser-confirm-target-text]")).toHaveText(
    "立即购买",
  );
  await expect(page.locator("[data-browser-confirm-url]")).toHaveText(
    "https://example.com/checkout",
  );
  const payload = await page
    .locator("[data-browser-confirm-payload]")
    .innerText();
  expect(payload).toContain("立即购买");
  expect(payload).toContain("https://example.com/checkout");
  await shot3066(page, "01-confirm-card-visible");

  const before = (await actionExecs(page)).filter(
    (e) => e.decision === "confirmed",
  ).length;
  await page.locator("[data-browser-confirm-ok]").click();
  await expect(cards).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (await actionExecs(page)).filter((e) => e.decision === "confirmed")
          .length,
    )
    .toBe(before + 1);
  const execs = (await actionExecs(page)).filter(
    (e) => e.decision === "confirmed",
  );
  expect(execs[execs.length - 1].action).toBe("click");
  const pending = await pendingActions(page);
  expect(pending.filter((a) => a.status === "pending").length).toBe(0);
  await expect(page.locator("[data-browser-confirm-card]")).toHaveCount(0);
  await shot3066(page, "02-confirm-card-confirmed");
});

test("拒绝后零执行无残留；type 摘要含字数；Esc 先关确认卡不关 ⌘K（票 2.2）", async ({
  page,
}) => {
  await boot(page);
  await createBrowserTab(page, "https://p0.example/");
  await submitTurn(page, "browser_action type");

  const cards = page.locator("[data-browser-confirm-card]");
  await expect(cards).toHaveCount(1);
  await expect(page.locator("[data-browser-confirm-selector]")).toHaveText(
    "#email",
  );
  const payload = await page
    .locator("[data-browser-confirm-payload]")
    .innerText();
  expect(payload).toContain("输入 14 字");
  expect(payload).toContain("me@example.com");
  await shot3066(page, "03-type-card-visible");

  const confirmedBefore = (await actionExecs(page)).filter(
    (e) => e.decision === "confirmed",
  ).length;
  await page.locator("[data-browser-confirm-cancel]").click();
  await expect(cards).toHaveCount(0);
  const afterReject = await actionExecs(page);
  expect(
    afterReject.filter((e) => e.decision === "confirmed").length,
  ).toBe(confirmedBefore);
  const rejected = (await pendingActions(page)).filter(
    (a) => a.status === "rejected",
  );
  expect(rejected.length).toBeGreaterThanOrEqual(1);

  // Esc：确认卡与 ⌘K 浮层同时打开 → Esc 只关闭确认卡
  await submitTurn(page, "browser_action click");
  await expect(cards).toHaveCount(1);
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_ai_store__: { getState: () => { openOverlay: () => void } };
    };
    w.__biaoyue_ai_store__.getState().openOverlay();
  });
  await expect(page.locator("[data-ai-overlay]")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(cards).toHaveCount(0);
  await expect(page.locator("[data-ai-overlay]")).toHaveCount(1);
  await shot3066(page, "04-esc-card-closed");
  // 再次 Esc 关闭 ⌘K 浮层
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-ai-overlay]")).toHaveCount(0);
  const finalExecs = await actionExecs(page);
  expect(
    finalExecs.filter((e) => e.decision === "confirmed").length,
  ).toBe(confirmedBefore);
  await expect(page.locator("[data-browser-confirm-card]")).toHaveCount(0);
});

test("无待确认动作时无确认卡节点（空态无残留，票 2.2）", async ({ page }) => {
  await boot(page);
  await expect(page.locator("[data-browser-confirm-card]")).toHaveCount(0);
  await expect(page.locator("[data-browser-confirm-list]")).toHaveCount(0);
  await shot3066(page, "05-no-confirm-card");
});

// ── 票 3.1：download 目的地选择（downloads 默认 / inbox staging）────────────
const ART_3067 = path.join(process.cwd(), ".artifacts/3067");

function shot3067(page: Page, name: string) {
  mkdirSync(ART_3067, { recursive: true });
  return page.screenshot({ path: path.join(ART_3067, `${name}.png`) });
}

test("download 确认卡目的地：默认 downloads；选 inbox 确认后记录目的地（票 3.1）", async ({
  page,
}) => {
  await boot(page);
  await createBrowserTab(page, "https://p0.example/");
  await submitTurn(page, "browser_action download https://example.com/report.xlsx");

  const cards = page.locator("[data-browser-confirm-card]");
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAttribute("data-browser-confirm-action", "download");
  const dest = page.locator("[data-browser-confirm-destination]");
  await expect(dest).toHaveCount(1);
  await expect(dest).toHaveValue("downloads");
  const payload = await page
    .locator("[data-browser-confirm-payload]")
    .innerText();
  expect(payload).toContain("report.xlsx");
  expect(payload).toContain("https://example.com/report.xlsx");
  await shot3067(page, "01-download-confirm-default");

  // 选择 inbox 并确认
  await dest.selectOption("inbox");
  await page.locator("[data-browser-confirm-ok]").click();
  await expect(cards).toHaveCount(0);
  await expect
    .poll(async () => {
      const list = await actionExecs(page);
      const last = list[list.length - 1];
      return last ? last.destination ?? "" : "";
    })
    .toBe("inbox");
  let execs = await actionExecs(page);
  expect(execs[execs.length - 1].action).toBe("download");
  expect(execs[execs.length - 1].decision).toBe("confirmed");
  await shot3067(page, "02-download-confirm-inbox");

  // 第二次：保持默认 downloads 并确认
  await submitTurn(page, "browser_action download https://example.com/budget.xlsx");
  await expect(cards).toHaveCount(1);
  await expect(page.locator("[data-browser-confirm-destination]")).toHaveValue(
    "downloads",
  );
  await page.locator("[data-browser-confirm-ok]").click();
  await expect(cards).toHaveCount(0);
  await expect
    .poll(async () => {
      const list = await actionExecs(page);
      const last = list[list.length - 1];
      return last ? last.destination ?? "" : "";
    })
    .toBe("downloads");
  execs = await actionExecs(page);
  expect(execs[execs.length - 1].action).toBe("download");
  await expect(page.locator("[data-browser-confirm-card]")).toHaveCount(0);
  await shot3067(page, "03-download-confirm-downloads");
  await expect(page.locator("[data-browser-confirm-list]")).toHaveCount(0);
  await shot3067(page, "04-download-confirm-cleared");
});

// ── 票 3.2：下载完成通知「用标月打开」（docx / xlsx / pptx）────────────────
const ART_3068 = path.join(process.cwd(), ".artifacts/3068");

function shot3068(page: Page, name: string) {
  mkdirSync(ART_3068, { recursive: true });
  return page.screenshot({ path: path.join(ART_3068, `${name}.png`) });
}

test("下载完成通知：office 三格式带「用标月打开」并可打开；zip / 失败无按钮（票 3.2）", async ({
  page,
}) => {
  await boot(page);
  const notice = page.getByTestId("app-notice");
  const actionBtn = page.locator("[data-app-notice-action]");

  const emitDownload = (path: string, success: boolean) =>
    page.evaluate(
      ([p, s]) => {
        (
          window as unknown as {
            __mock_emit__: (event: string, payload: unknown) => void;
          }
        ).__mock_emit__("browser://download", {
          url: `https://example.com/${String(p).split("/").pop()}`,
          path: p,
          success: s,
        });
      },
      [path, success],
    );

  // docx 成功 → 按钮出现，文本「用标月打开」
  await emitDownload("/Users/me/Downloads/report.docx", true);
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("下载完成");
  await expect(notice).toContainText("report.docx");
  await expect(actionBtn).toHaveCount(1);
  await expect(actionBtn).toHaveText("用标月打开");
  await shot3068(page, "01-docx-notice-action");

  // 点击 → 在标月打开该文件（页签出现），通知清除无残留
  await actionBtn.click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const w = window as unknown as {
          __biaoyue_store__: {
            getState: () => { tabs: Record<string, { path?: string }> };
          };
        };
        return Object.values(w.__biaoyue_store__.getState().tabs).map(
          (t) => t.path ?? "",
        );
      }),
    )
    .toContain("/Users/me/Downloads/report.docx");
  await expect(page.getByTestId("app-notice")).toHaveCount(0);
  await shot3068(page, "02-opened-in-app");

  // xlsx 与 pptx 同样带按钮
  await emitDownload("/Users/me/Downloads/budget.xlsx", true);
  await expect(actionBtn).toHaveCount(1);
  await emitDownload("/Users/me/Downloads/slides.pptx", true);
  await expect(actionBtn).toHaveCount(1);
  await shot3068(page, "03-pptx-notice-action");

  // zip 成功 → 无按钮
  await emitDownload("/Users/me/Downloads/setup.zip", true);
  await expect(notice).toContainText("setup.zip");
  await expect(actionBtn).toHaveCount(0);
  await shot3068(page, "04-zip-no-action");

  // docx 下载失败 → 无按钮，文案「下载失败」
  await emitDownload("/Users/me/Downloads/broken.docx", false);
  await expect(notice).toContainText("下载失败");
  await expect(actionBtn).toHaveCount(0);
  await expect(page.locator("[data-app-notice-action]")).toHaveCount(0);
  await shot3068(page, "05-failure-no-action");

  // 通知消失后无残留
  await page.waitForTimeout(2800);
  await expect(page.getByTestId("app-notice")).toHaveCount(0);
  await expect(page.locator("[data-app-notice-action]")).toHaveCount(0);
});
