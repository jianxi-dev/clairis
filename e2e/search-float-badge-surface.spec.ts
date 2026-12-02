import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * #1842 搜索结果行尾快捷键徽标：面已加载但缺 `local-search-row-pick` 时仍显示 ⌘N。
 *
 * 已安装用户的磁盘默认 keybindings.json 是 #1785 之前的旧快照（Rust materialize
 * 磁盘优先、不回填新条目），面非空却缺该 id；旧实现返回 null → 徽标空。
 * 这里用 `window.__biaoyue_keybindings__` 在 app 运行前注入面，复现真机面。
 */

const DOC = "# 属性面板\n\n属性一\n\n属性二\n\n属性三\n";

const RESOURCES = path.resolve(
  process.cwd(),
  "src-tauri/src/resources/keybindings.default.json",
);

type KeybindingItem = {
  id: string;
  keys: { global?: string; local?: string };
  command: string;
  kind: "chord" | "hold";
  family: string;
  label: string;
  context?: string;
  core: boolean;
  implemented: boolean;
  remappable: boolean;
};

function defaultItems(): KeybindingItem[] {
  return (
    JSON.parse(readFileSync(RESOURCES, "utf8")) as { items: KeybindingItem[] }
  ).items;
}

async function boot(page: Page, items: KeybindingItem[]): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript((kb) => {
    (
      window as unknown as { __biaoyue_keybindings__: KeybindingItem[] }
    ).__biaoyue_keybindings__ = kb;
  }, items);
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page): Promise<void> {
  await page.evaluate((content) => {
    (
      window as unknown as {
        __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
      }
    ).__biaoyue_openFile__("/Users/test/badge.md", content, "badge.md");
  }, DOC);
}

const ART_1842 = path.resolve(process.cwd(), ".artifacts/1842");

/** ui-surface 证据：截图 + 按 state 去重合并进 state-coverage.json。 */
async function recordState1842(page: Page, state: string): Promise<void> {
  mkdirSync(ART_1842, { recursive: true });
  const file = path.join(ART_1842, `${state}.png`);
  await page.screenshot({ path: file });
  const manifest = path.join(ART_1842, "state-coverage.json");
  let states: Array<Record<string, string>> = [];
  try {
    states = JSON.parse(readFileSync(manifest, "utf8")).states ?? [];
  } catch {
    states = [];
  }
  states = states.filter((s) => s.state !== state);
  states.push({
    state,
    screenshot: path.relative(process.cwd(), file),
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
  writeFileSync(
    manifest,
    `${JSON.stringify({ task: "1842-search-badge-surface-fallback", states }, null, 2)}\n`,
  );
}

async function openSearch(page: Page): Promise<void> {
  await page.keyboard.press("Meta+f");
  const input = page.locator('[data-testid="search-float-input"]');
  await expect(input).toBeFocused();
  await input.fill("属性");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(4);
}

test("面非空缺 local-search-row-pick：选中行 ↵、其余可见行 ⌘N（回落代码默认）", async ({
  page,
}) => {
  const stale = defaultItems().filter(
    (item) => item.id !== "local-search-row-pick",
  );
  await boot(page, stale);
  await openDoc(page);
  await openSearch(page);

  const rows = page.locator('[data-testid="search-float-hit"]');
  await expect(rows.nth(0).locator(".search-float-key")).toHaveText("↵");
  await expect(rows.nth(1).locator(".search-float-key")).toHaveText("⌘2");
  await expect(rows.nth(2).locator(".search-float-key")).toHaveText("⌘3");
  await expect(rows.nth(3).locator(".search-float-key")).toHaveText("⌘4");
  await recordState1842(page, "01-stale-surface-badges");

  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1).locator(".search-float-key")).toHaveText("↵");
  await expect(rows.nth(0).locator(".search-float-key")).toHaveText("⌘1");
  await recordState1842(page, "02-selection-moved");

  await page.locator('[data-testid="search-float-input"]').fill("");
  await expect(page.locator('[data-testid="search-float-hit"]')).toHaveCount(0);
  await expect(
    page.locator('[data-testid="search-float-results"]'),
  ).toBeHidden();
  await recordState1842(page, "04-empty-query-no-results");
});

test("面含该 id 且重映射 ⌥1–9：徽标显示 ⌥ 前缀（回落不覆盖面项）", async ({
  page,
}) => {
  const remapped = defaultItems().map((item) =>
    item.id === "local-search-row-pick"
      ? { ...item, keys: { local: "⌥1–9" } }
      : item,
  );
  await boot(page, remapped);
  await openDoc(page);
  await openSearch(page);

  const rows = page.locator('[data-testid="search-float-hit"]');
  await expect(rows.nth(0).locator(".search-float-key")).toHaveText("↵");
  await expect(rows.nth(1).locator(".search-float-key")).toHaveText("⌥2");
  await expect(rows.nth(2).locator(".search-float-key")).toHaveText("⌥3");
  await expect(rows.nth(3).locator(".search-float-key")).toHaveText("⌥4");
  await recordState1842(page, "03-remapped-alt-badges");
});
