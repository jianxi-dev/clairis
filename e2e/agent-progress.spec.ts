import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * Agent 回合进度与取消（agent-citations-suggestions 2.3 / design §D2）。
 *
 * 走 e2e/mocks/tauri-mock.js：`run_agent_turn` 会发 `agent_turn_progress`，
 * 「取消测试」挂起等待 `agent_cancel`。⌘ 用 Control 代替。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2860");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t: string) => void;
    };
    w.__biaoyue_openFile__("/tmp/ap/a.md", "# 甲\n\n正文。", "甲笔记");
  });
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

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

/** 发送并处理可能出现的确认卡；快/慢回合都等到可观察状态再返回。 */
async function send(page: Page, text: string): Promise<void> {
  const beforeAssistant = await page
    .locator("[data-ai-message][data-role='assistant']")
    .count();
  await page.locator("[data-ai-input]").fill(text);
  await page.locator("[data-ai-send]").click();
  const confirm = page.locator("[data-ai-confirm-ok]");
  const progress = page.locator("[data-agent-progress]");
  await expect
    .poll(async () => {
      if (await confirm.isVisible().catch(() => false)) return "confirm";
      if (await progress.isVisible().catch(() => false)) return "running";
      const assistantCount = await page
        .locator("[data-ai-message][data-role='assistant']")
        .count();
      if (assistantCount > beforeAssistant) return "done";
      return "pending";
    })
    .not.toBe("pending");
  if (await confirm.isVisible().catch(() => false)) {
    await confirm.click();
  }
}

test("回合进度出现后消失、消息到达、发送键恢复", async ({ page }) => {
  await boot(page);
  await openSidebar(page);

  await send(page, "慢回答");

  await expect(page.locator("[data-agent-progress]")).toBeVisible();
  await shot(page, "01-progress-visible");

  await expect(page.locator("[data-agent-progress]")).toHaveCount(0);
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBeGreaterThanOrEqual(2);
  await page.locator("[data-ai-input]").fill("继续");
  await expect(page.locator("[data-ai-send]")).toBeEnabled();
  await expect(
    page.locator('[data-session-item][data-session-running="true"]'),
  ).toHaveCount(0);
  await shot(page, "02-progress-cleared");
});

test("取消：点取消后进度消失、出现「已取消」、可再发消息", async ({ page }) => {
  await boot(page);
  await openSidebar(page);

  await send(page, "取消测试");
  await expect(page.locator("[data-agent-progress]")).toBeVisible();
  await expect(page.locator("[data-agent-progress]")).toContainText("执行工具");
  await shot(page, "03-cancel-pending");

  await page.locator('[data-testid="agent-cancel"]').click();

  await expect(page.locator("[data-agent-progress]")).toHaveCount(0);
  await expect(page.locator("[data-ai-message][data-role='assistant']")).toContainText(
    "已取消",
  );
  const cancelledText = await page
    .locator("[data-ai-message][data-role='assistant']")
    .last()
    .innerText();
  expect(cancelledText).not.toContain("kind");
  expect(cancelledText).not.toContain("turnId");
  await shot(page, "04-cancelled-message");

  await send(page, "你好");
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBeGreaterThanOrEqual(4);
  await page.locator("[data-ai-input]").fill("继续");
  await expect(page.locator("[data-ai-send]")).toBeEnabled();
  await shot(page, "05-cancel-then-resend");
});

test("后台会话运行指示：切到 B 后 A 仍显示运行中，取消后清除", async ({
  page,
}) => {
  await boot(page);
  await openSidebar(page);

  await send(page, "取消测试");
  await expect(page.locator("[data-agent-progress]")).toBeVisible();

  await page.locator('[data-testid="agent-session-new"]').click();
  await expect(page.locator("[data-ai-message]")).toHaveCount(0);

  const runningItem = page.locator(
    '[data-session-item][data-session-running="true"]',
  );
  await expect(runningItem).toHaveCount(1);
  const runningId = await runningItem.getAttribute("data-session-id");
  expect(runningId).toBe("default");
  await shot(page, "06-background-running");

  await page.locator('[data-testid="agent-cancel"]').click();
  await expect(
    page.locator('[data-session-item][data-session-running="true"]'),
  ).toHaveCount(0);
  await expect(page.locator("[data-agent-progress]")).toHaveCount(0);
  await shot(page, "07-background-cancelled");
});

test("进度文本随事件变化（准备中 → 执行工具）", async ({ page }) => {
  await boot(page);
  await openSidebar(page);

  await send(page, "取消测试");
  const progress = page.locator("[data-agent-progress]");
  await expect(progress).toBeVisible();
  await expect(progress).toContainText(/准备中|等待模型|执行工具/);
  await shot(page, "08-progress-text");

  await page.locator('[data-testid="agent-cancel"]').click();
  await expect(progress).toHaveCount(0);
});
