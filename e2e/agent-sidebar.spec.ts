import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * 右侧 Agent 边栏（agent-citations-suggestions 2.1 / design-system §7.9）。
 *
 * 覆盖：旧形态清零、右图标 / ⌘⇧A 开合、默认宽度 360±1、Esc 层级顺序、
 * 会话历史保留、键位与命令数据面。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2858");

mkdirSync(ART, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openFile(page: Page, p: string): Promise<void> {
  await page.evaluate((file) => {
    const w = window as unknown as {
      __biaoyue_openFile__: (
        path: string,
        content: string,
        title: string,
      ) => void;
    };
    w.__biaoyue_openFile__(file, `# ${file.split("/").pop()}\n\n内容。`, "doc");
  }, p);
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

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

test("旧 AI 形态清零；右图标唯一，点击 / ⌘⇧A 开合", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/as/a.md");

  await expect(page.locator("[data-ai-bubble]")).toHaveCount(0);
  await expect(page.locator("[data-ai-docked]")).toHaveCount(0);
  await expect(page.locator("[data-ai-entry]")).toHaveCount(0);
  await expect(
    page.locator('[data-testid="pane-toggle-right"]'),
  ).toHaveCount(1);

  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  await expect(page.locator("[data-ai-input]")).toBeVisible();
  await shot(page, "01-open");

  await page.keyboard.press("Control+Shift+A");
  await expect(page.locator("[data-agent-sidebar]")).toHaveCount(0);
  await shot(page, "02-closed-no-forms");

  await page.keyboard.press("Control+Shift+A");
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
});

test("默认宽度 360px（±1）；拖拽钳制在 280–560 并记忆", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/as/b.md");
  await page.locator('[data-testid="pane-toggle-right"]').click();

  const sidebar = page.locator("[data-agent-sidebar]");
  await expect(sidebar).toBeVisible();
  const box = await sidebar.boundingBox();
  if (!box) throw new Error("边栏不可测量");
  expect(Math.abs(box.width - 360)).toBeLessThanOrEqual(1);

  const width = await sidebar.evaluate(
    (el) => getComputedStyle(el).width,
  );
  expect(width).toBe("360px");

  const resize = page.locator("[data-agent-sidebar-resize]");
  const rb = await resize.boundingBox();
  if (!rb) throw new Error("拖拽条不可测量");
  const track = rb.x + rb.width / 2;
  await page.mouse.move(track, rb.y + rb.height / 2);
  await page.mouse.down();
  await page.mouse.move(track - 400, rb.y + rb.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => (await sidebar.boundingBox())?.width ?? 0)
    .toBeLessThanOrEqual(561);
  const dragged = await sidebar.boundingBox();
  expect(Math.round(dragged?.width ?? 0)).toBe(560);
  await shot(page, "03-dragged-max-560");

  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
    };
    w.__biaoyue_store__.getState().setScene("workspace");
  });
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(sidebar).toBeVisible();
  const remembered = await sidebar.boundingBox();
  expect(Math.round(remembered?.width ?? 0)).toBe(560);
});

test("Esc 层级：确认卡 → 边栏 → 全屏 → 阅读态", async ({ page }) => {
  await boot(page);
  await openFile(page, "/tmp/as/c.md");

  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();

  await page.locator("[data-ai-input]").fill("换成深色主题");
  await page.locator("[data-ai-send]").click();
  await expect(page.locator("[data-ai-confirm-card]")).toBeVisible();

  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_store__: {
        getState: () => {
          toggleFullscreenPane: () => void;
          setReadingMode: (v: boolean) => void;
        };
      };
    };
    const s = w.__biaoyue_store__.getState();
    s.toggleFullscreenPane();
    s.setReadingMode(true);
  });
  await expect(
    page.locator("[data-pane-id][data-fullscreen='true']"),
  ).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-ai-confirm-card]")).toHaveCount(0);
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  await expect(
    page.locator("[data-pane-id][data-fullscreen='true']"),
  ).toHaveCount(1);
  await shot(page, "04-esc-confirm-closed");

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-agent-sidebar]")).toHaveCount(0);
  await expect(
    page.locator("[data-pane-id][data-fullscreen='true']"),
  ).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(
    page.locator("[data-pane-id][data-fullscreen='true']"),
  ).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(page.locator(".preview-content")).toBeVisible();
});

test("发消息后 Esc 收起、⌘⇧A 重开：会话历史保留且无浮层残留", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/tmp/as/retain.md");
  await page.locator('[data-testid="pane-toggle-right"]').click();
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();

  await page.locator("[data-ai-input]").fill("换成深色主题");
  await page.locator("[data-ai-send]").click();
  await expect(page.locator("[data-ai-confirm-card]")).toBeVisible();
  await page.locator("[data-ai-confirm-ok]").click();
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBeGreaterThanOrEqual(2);
  const before = await page.locator("[data-ai-message]").count();

  await page.keyboard.press("Escape");
  await expect(page.locator("[data-agent-sidebar]")).toHaveCount(0);

  await page.keyboard.press("Control+Shift+A");
  await expect(page.locator("[data-agent-sidebar]")).toBeVisible();
  await expect
    .poll(() => page.locator("[data-ai-message]").count())
    .toBe(before);
  await expect(page.locator("[data-ai-overlay]")).toHaveCount(0);
  await shot(page, "05-sidebar-history-retained");
});

test("键位与命令数据面：global-agent-sidebar / toggle-agent-sidebar", async ({
  page,
}) => {
  await boot(page);
  await openFile(page, "/tmp/as/d.md");

  const result = await page.evaluate(async () => {
    const kb = (await import(
      "/src-tauri/src/resources/keybindings.default.json",
      { with: { type: "json" } }
    )) as {
      default: { items: { id: string; keys: { global?: string }; command: string }[] };
    };
    const cmds = (await import(
      "/src-tauri/src/resources/commands.default.json",
      { with: { type: "json" } }
    )) as { default: { commands: { id: string; label: string }[] } };
    const kbIds = kb.default.items.map((i) => i.id);
    const entry = kb.default.items.find((i) => i.id === "global-agent-sidebar");
    return {
      hasOldKb: kbIds.includes("global-ai-bubble"),
      entry,
      hasNewCmd: cmds.default.commands.some((c) => c.id === "toggle-agent-sidebar"),
      hasOldCmd: cmds.default.commands.some((c) => c.id === "toggle-ai-form"),
      cmdLabel: cmds.default.commands.find((c) => c.id === "toggle-agent-sidebar")
        ?.label,
    };
  });

  expect(result.hasOldKb).toBe(false);
  expect(result.entry?.keys.global).toBe("⌘⇧A");
  expect(result.entry?.command).toBe("toggle-agent-sidebar");
  expect(result.hasNewCmd).toBe(true);
  expect(result.hasOldCmd).toBe(false);
  expect(result.cmdLabel).toBe("切换右侧 Agent 边栏");
});
