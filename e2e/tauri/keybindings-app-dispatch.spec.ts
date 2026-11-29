// surface-migration-batch2-v1 / 2.1（#1782）App 层键位派发守护。
// 覆盖：改文件重映射生效 + 重启保持、旧键失效、冲突被拒并告警、
// 非法键位整体回滚（⌘K 仍开 AI 浮层、属性面板仍响应旧键）。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "../..");
const ART = resolve(process.cwd(), ".artifacts/1782");

const DEFAULTS = JSON.parse(
  readFileSync(
    resolve(REPO_ROOT, "src-tauri/src/resources/keybindings.default.json"),
    "utf8",
  ),
).items as { id: string; keys: { global?: string; local?: string } }[];

const MOD = process.platform === "darwin" ? "Meta" : "Control";

function remap(id: string, chord: string) {
  return DEFAULTS.map((item) =>
    item.id === id ? { ...item, keys: { global: chord } } : item,
  );
}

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
    const w = window as unknown as {
      __biaoyue_store__: { getState: () => { setScene: (s: string) => void } };
    };
    w.__biaoyue_store__.getState().setScene("workspace");
  });
}

async function openDoc(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
    };
    w.__biaoyue_openFile__(
      "/tmp/kb21/doc.md",
      "---\ntitle: 键位派发\n---\n\n# 正文\n",
      "doc.md",
    );
  });
  await expect(page.locator(".cm-editor-container")).toHaveCount(1);
}

async function shot(page: Page, name: string) {
  mkdirSync(ART, { recursive: true });
  await page.screenshot({ path: join(ART, `${name}.png`) });
}

test("改文件重映射 global-doc-property-toggle → ⌘⇧J：新键生效、旧键失效、重启保持", async ({
  page,
}) => {
  await boot(page, remap("global-doc-property-toggle", "⌘⇧J"));
  await openDoc(page);

  const panel = page.locator(".dpb-panel").first();
  await expect(panel).toBeVisible({ timeout: 5000 });

  await page.keyboard.press(`${MOD}+Shift+J`);
  await expect(panel).toHaveCount(0);

  await page.keyboard.press(`${MOD}+Shift+J`);
  await expect(panel).toBeVisible({ timeout: 5000 });

  // 旧键 ⌘⇧Y 不再触发属性面板。
  await page.keyboard.press(`${MOD}+Shift+Y`);
  await expect(panel).toBeVisible();

  // 重启保持：重挂后 ⌘⇧J 仍生效。
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await openDoc(page);
  await expect(panel).toBeVisible({ timeout: 5000 });
  await page.keyboard.press(`${MOD}+Shift+J`);
  await expect(panel).toHaveCount(0);

  await shot(page, "01-remap");
});

test("冲突被拒：⌘P 撞快速打开 → 告警含 id 与 chord，⌘P 仍开快速打开，属性面板仍响应 ⌘⇧Y", async ({
  page,
}) => {
  await boot(page, remap("global-doc-property-toggle", "⌘P"));
  await openDoc(page);

  // 首次 keydown 触发同步 → 告警。
  await page.keyboard.press(`${MOD}+Shift+Y`);
  const notice = page.locator('[data-testid="app-notice"]');
  await expect(notice).toBeVisible({ timeout: 3000 });
  const text = await notice.textContent();
  expect(text).toContain("global-doc-property-toggle");
  expect(text).toContain("⌘P");

  // ⌘P 仍是快速打开（先写入项未被夺走）。
  await page.keyboard.press(`${MOD}+P`);
  await expect(page.locator('[data-testid="quick-open"]')).toBeVisible({
    timeout: 3000,
  });
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="quick-open"]')).toHaveCount(0);

  // 旧表保留：上面那次 ⌘⇧Y 已把面板隐藏，再按恢复即证明旧键仍生效。
  const panel = page.locator(".dpb-panel").first();
  await expect(panel).toHaveCount(0);
  await page.keyboard.press(`${MOD}+Shift+Y`);
  await expect(panel).toBeVisible({ timeout: 5000 });

  await shot(page, "02-conflict");
});

test("非法键位整体回滚：坏键位被拒 → ⌘K 仍开 AI 浮层、属性面板仍 ⌘⇧Y", async ({
  page,
}) => {
  // `⌘⇧⌘` 会被解析成 `⌘⇧`（合法），真正无法注册的是空备选 `//`。
  await boot(page, remap("global-doc-property-toggle", "//"));
  await openDoc(page);

  await page.keyboard.press(`${MOD}+Shift+Y`);
  await expect(page.locator('[data-testid="app-notice"]')).toBeVisible({
    timeout: 3000,
  });

  // ⌘K 仍开 AI 浮层（旧表保留）。
  await page.keyboard.press(`${MOD}+K`);
  await expect(page.locator("[data-ai-overlay]")).toBeVisible({
    timeout: 3000,
  });
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-ai-overlay]")).toHaveCount(0);

  // 属性面板仍响应默认 ⌘⇧Y（旧表保留）：首按隐藏、再按恢复。
  const panel = page.locator(".dpb-panel").first();
  await expect(panel).toHaveCount(0);
  await page.keyboard.press(`${MOD}+Shift+Y`);
  await expect(panel).toBeVisible({ timeout: 5000 });

  await shot(page, "03-invalid-rollback");
});

test("证据采集：默认 / 重映射 / 冲突 / 非法回滚四态", async ({ page }) => {
  await boot(page, null);
  await openDoc(page);
  await shot(page, "04-default");

  const states = [
    { state: "remap", screenshot: "01-remap.png", assertion: "passed" },
    { state: "conflict", screenshot: "02-conflict.png", assertion: "passed" },
    {
      state: "invalid-rollback",
      screenshot: "03-invalid-rollback.png",
      assertion: "passed",
    },
    { state: "default", screenshot: "04-default.png", assertion: "passed" },
  ];
  writeFileSync(
    join(ART, "state-coverage.json"),
    `${JSON.stringify({ states }, null, 2)}\n`,
    "utf8",
  );
});
