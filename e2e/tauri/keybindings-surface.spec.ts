import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");

const DEFAULTS = JSON.parse(
  readFileSync(
    resolve(REPO_ROOT, "src-tauri/src/resources/keybindings.default.json"),
    "utf8",
  ),
).items as { id: string; label: string }[];

const FALLBACK_IDS = DEFAULTS.map((item) => item.id);

async function boot(page: Page, keybindings: unknown[] | null = null) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (keybindings !== null) {
    await page.addInitScript((items) => {
      (window as unknown as Record<string, unknown>).__biaoyue_keybindings__ =
        items;
    }, keybindings);
  }
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setScene: (s: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
}

async function openOverlay(page: Page) {
  await page.keyboard.press("Shift+/");
  await expect(page.locator('[data-testid="shortcut-overlay"]')).toBeVisible();
}

test("默认态：总览行数等于默认源，data-shortcut-id 与默认源 id 集合相等", async ({
  page,
}) => {
  await boot(page);
  await openOverlay(page);

  const rows = page.locator('[data-testid="shortcut-row"]');
  await expect(rows).toHaveCount(DEFAULTS.length);
  const ids = await rows.evaluateAll((els) =>
    els.map((el) => el.getAttribute("data-shortcut-id")),
  );
  expect(new Set(ids)).toEqual(new Set(FALLBACK_IDS));
});

test("面覆盖：注入 2 项后总览只显示 2 行，新 label 生效、旧 label 归零", async ({
  page,
}) => {
  const override = [
    {
      id: "global-quick-open",
      keys: { global: "⌘P" },
      command: "quick-open",
      kind: "chord",
      family: "global",
      label: "测试打开",
      core: true,
      implemented: true,
      remappable: true,
    },
    {
      id: "file-save",
      keys: { global: "⌘S" },
      command: "save-file",
      kind: "chord",
      family: "file",
      label: "测试保存",
      implemented: true,
      remappable: true,
    },
  ];
  await boot(page, override);
  await openOverlay(page);

  const rows = page.locator('[data-testid="shortcut-row"]');
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "测试打开" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "测试保存" })).toHaveCount(1);

  const labels = await rows.evaluateAll((els) =>
    els.map((el) => el.textContent ?? ""),
  );
  const oldLabel = DEFAULTS.find(
    (item) => item.id === "global-quick-open",
  )!.label;
  expect(labels.some((text) => text.includes(oldLabel))).toBe(false);
});
const ART = resolve(process.cwd(), ".artifacts/1781");

async function shot(page: Page, name: string) {
  mkdirSync(ART, { recursive: true });
  await page.screenshot({ path: join(ART, `${name}.png`) });
}

test("证据采集：默认 / 覆盖 / 关闭 / 设置核心四态", async ({ page }) => {
  await boot(page);
  await openOverlay(page);
  await expect(page.locator('[data-testid="shortcut-row"]')).toHaveCount(
    DEFAULTS.length,
  );
  await shot(page, "keybindings-default");

  const override = [
    {
      id: "global-quick-open",
      keys: { global: "⌘P" },
      command: "quick-open",
      kind: "chord",
      family: "global",
      label: "测试打开",
      core: true,
      implemented: true,
      remappable: true,
    },
    {
      id: "file-save",
      keys: { global: "⌘S" },
      command: "save-file",
      kind: "chord",
      family: "file",
      label: "测试保存",
      implemented: true,
      remappable: true,
    },
  ];
  await page.addInitScript((items) => {
    (window as unknown as Record<string, unknown>).__biaoyue_keybindings__ =
      items;
  }, override);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openOverlay(page);
  await expect(page.locator('[data-testid="shortcut-row"]')).toHaveCount(2);
  await shot(page, "keybindings-override");

  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="shortcut-overlay"]')).toHaveCount(0);
  await shot(page, "keybindings-closed");

  await page.addInitScript(() => {
    (window as unknown as Record<string, unknown>).__biaoyue_keybindings__ = [];
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setScene: (s: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setScene("settings");
  });
  await page.waitForSelector('[data-testid="settings-scene"]', {
    timeout: 5000,
  });
  await page.locator('[data-settings-nav="shortcuts"]').click();
  await expect(page.locator('[data-testid="shortcut-core"]')).toHaveCount(7);
  await shot(page, "keybindings-settings");

  writeFileSync(
    join(ART, "state-coverage.json"),
    JSON.stringify(
      {
        states: [
          {
            state: "default-65",
            screenshot: "keybindings-default.png",
            assertion: "passed",
          },
          {
            state: "override-2",
            screenshot: "keybindings-override.png",
            assertion: "passed",
          },
          {
            state: "closed-no-residue",
            screenshot: "keybindings-closed.png",
            assertion: "passed",
          },
          {
            state: "settings-core-7",
            screenshot: "keybindings-settings.png",
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    ),
    "utf8",
  );
});
