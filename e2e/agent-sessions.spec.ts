import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 多会话 / 会话持久化与恢复 / 上下文 chips / ⌘K 在右侧继续
 * （agent-citations-suggestions 2.2 / design §D7）。
 *
 * 走 e2e/mocks/tauri-mock.js：会话落 localStorage（biaoyue.mock.sessions），
 * reload 后仍在；⌘ 用 Control 代替（App 判定 metaKey || ctrlKey）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2859");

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
): Promise<void> {
  await page.evaluate(
    ([file, t]) => {
      const w = window as unknown as {
        __biaoyue_openFile__: (
          path: string,
          content: string,
          title: string,
        ) => void;
      };
      w.__biaoyue_openFile__(file, `# ${t}\n\n这是正文段落，用于选区与上下文 chips 验证。`, t);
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

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

/** 发一条会拿到纯文本回复的消息；自由文本首次会弹确认卡，这里确认掉。 */
async function sendPlain(page: Page, text: string): Promise<void> {
  await page.locator("[data-ai-input]").fill(text);
  await page.locator("[data-ai-send]").click();
  const confirmOk = page.locator("[data-ai-confirm-ok]");
  await expect
    .poll(async () => {
      if (await confirmOk.isVisible().catch(() => false)) return "confirm";
      if ((await page.locator("[data-ai-message]").count()) >= 2) return "done";
      return "pending";
    })
    .not.toBe("pending");
  if (await confirmOk.isVisible().catch(() => false)) {
    await confirmOk.click();
  }
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBeGreaterThanOrEqual(2);
}

test("多会话：新建 / 切换消息隔离 / 关闭会话", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/s1/a.md", "会话一");
  await openSidebar(page);

  await expect(page.locator('[data-testid="agent-session-new"]')).toContainText(
    "新会话",
  );
  await sendPlain(page, "你好");
  const firstCount = await page.locator("[data-ai-message]").count();
  expect(firstCount).toBeGreaterThanOrEqual(2);
  await shot(page, "01-sessions-default");

  await page.locator('[data-testid="agent-session-new"]').click();
  await expect(page.locator("[data-ai-message]")).toHaveCount(0);
  await expect(
    page.locator('[data-session-item][data-active="true"]'),
  ).toHaveCount(1);
  const newId = await page
    .locator('[data-session-item][data-active="true"]')
    .getAttribute("data-session-id");
  expect(newId).toBeTruthy();
  await shot(page, "02-session-new-empty");

  await page
    .locator(`[data-session-item][data-session-id="default"] [data-session-title]`)
    .click();
  await expect(page.locator("[data-ai-message]")).toHaveCount(firstCount);
  expect(
    await page
      .locator('[data-session-item][data-active="true"]')
      .getAttribute("data-session-id"),
  ).toBe("default");

  await page
    .locator(`[data-session-item][data-session-id="${newId}"] [data-session-close]`)
    .click();
  await expect(
    page.locator(`[data-session-item][data-session-id="${newId}"]`),
  ).toHaveCount(0);
  await expect(page.locator("[data-ai-message]")).toHaveCount(firstCount);
  await shot(page, "03-session-switched-multi");
});

test("上下文 chips：当前文档 / 选区 / 切换更新", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/s2/first.md", "第一份文档");
  await openSidebar(page);

  await expect(page.locator('[data-agent-chip="doc"]')).toHaveText("first.md");

  const para = page.locator(".preview-content p").first();
  await para.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
  });
  const chip = page.locator('[data-agent-chip="selection"]');
  await expect(chip).toBeVisible();
  await expect(chip).toContainText("选区");
  await expect(chip).toContainText("字");
  await shot(page, "04-chips-doc-selection");

  await openFile(page, "/tmp/s2/second.md", "第二份文档");
  await expect(page.locator('[data-agent-chip="doc"]')).toHaveText("second.md");
  await expect(page.locator('[data-agent-chip="doc"]')).not.toContainText(
    "first.md",
  );

  await page.evaluate(() => {
    window.getSelection()?.removeAllRanges();
    document.dispatchEvent(new Event("selectionchange"));
  });
  await expect(page.locator('[data-agent-chip="selection"]')).toHaveCount(0);
});

test("会话持久化：reload 后从 mock 存储恢复", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/s3/keep.md", "保留会话");
  await openSidebar(page);
  await sendPlain(page, "保存我");
  const before = await page.locator("[data-ai-message]").count();

  const stored = await page.evaluate(
    () => window.localStorage.getItem("biaoyue.mock.sessions"),
  );
  expect(stored).toBeTruthy();
  const map = JSON.parse(stored ?? "{}") as Record<
    string,
    { id: string; messages: unknown[] }
  >;
  const savedEntry = Object.entries(map).find(
    ([, s]) => s.messages.length >= 2,
  );
  expect(savedEntry).toBeTruthy();
  expect(savedEntry?.[0]).toBe(savedEntry?.[1].id);

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
    };
    w.__biaoyue_store__.getState().setScene("workspace");
  });
  await openSidebar(page);
  await expect(page.locator("[data-ai-message]")).toHaveCount(before);
  await shot(page, "05-session-restored");
});

test("⌘K 浮层「在右侧继续」把对话带进边栏", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/s4/k.md", "浮层继续");
  await page.keyboard.press("Control+k");
  await expect(page.locator("[data-ai-overlay]")).toBeVisible();

  await page.locator("[data-ai-input]").fill("润色一下");
  await page.locator("[data-ai-input]").press("Enter");
  const overlayConfirm = page.locator("[data-ai-overlay] [data-ai-confirm-card]");
  if (await overlayConfirm.isVisible().catch(() => false)) {
    await page.locator("[data-ai-overlay] [data-ai-confirm-ok]").click();
  }
  await expect
    .poll(() => page.locator("[data-ai-overlay] li").count())
    .toBeGreaterThanOrEqual(2);
  await expect(page.locator("[data-ai-continue-sidebar]")).toBeVisible();
  await shot(page, "06-k-overlay-result");

  await page.locator("[data-ai-continue-sidebar]").click();
  await expect(page.locator("[data-ai-overlay]")).toHaveCount(0);
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBeGreaterThanOrEqual(1);
  await shot(page, "07-k-continue-sidebar");
});
