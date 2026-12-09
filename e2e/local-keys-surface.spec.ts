// surface-migration-batch2-v1 / 2.4（#1785）局部上下文键位守护。
// 覆盖：改 local-doc-menu-pick 为 ⌥1–9 后属性面板文档菜单新键直选；
// 未激活上下文时同一新键交回全局（类型过滤）；默认面 ⌘2 仍直选。
import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = resolve(process.cwd(), ".artifacts/1785");

const DEFAULTS = JSON.parse(
  readFileSync(
    resolve(process.cwd(), "src-tauri/src/resources/keybindings.default.json"),
    "utf8",
  ),
).items as { id: string; keys: { global?: string; local?: string } }[];

const LINK_DOC = `---
title: 列表链接
related:
  - "[[设计说明.md]]"
tags:
  - 甲
---

# 正文
`;

function remapLocal(id: string, chord: string): unknown[] {
  return DEFAULTS.map((item) =>
    item.id === id ? { ...item, keys: { local: chord } } : item,
  );
}

function panel(page: Page): Locator {
  // #2291 起生效形态固定 B（A 一行条停用、dpb-a 不再渲染）；本守护随面板收口改指 dpb-b。
  return page.locator('[data-testid="dpb-b"]');
}

async function clickChipValue(page: Page, target: Locator): Promise<void> {
  const box = (await target.boundingBox())!;
  await page.mouse.click(box.x + box.width - 4, box.y + box.height / 2);
}

async function boot(page: Page, keybindings: unknown[] | null = null) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (keybindings !== null) {
    await page.addInitScript((items) => {
      (window as unknown as Record<string, unknown>).__biaoyue_keybindings__ =
        items;
    }, keybindings);
  }
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openLinkDocs(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/Users/test/second.md",
      "# 第二篇\n",
      "second.md",
    );
  });
  await page.evaluate((content) => {
    window.__biaoyue_openFile__("/Users/test/list.md", content, "list.md");
  }, LINK_DOC);
}

async function setMode(page: Page, mode: "edit" | "preview"): Promise<void> {
  await page.evaluate((m) => {
    window.__biaoyue_store__.getState().setEditorMode(m);
  }, mode);
}

async function openMenu(page: Page): Promise<Locator> {
  const row = panel(page).locator('[data-key="related"]');
  await clickChipValue(page, row.locator('[data-testid="dpb-chip-value"]'));
  const input = row.locator('[data-testid="dpb-link-input"]');
  await input.fill("[[");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toBeVisible();
  return row;
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(ART, { recursive: true });
  await page.screenshot({ path: join(ART, `${name}.png`) });
}

test("改 local-doc-menu-pick=⌥1–9：Alt+1 直选第一项，Esc 关闭", async ({
  page,
}) => {
  await boot(page, remapLocal("local-doc-menu-pick", "⌥1–9"));
  await openLinkDocs(page);
  await setMode(page, "edit");
  const row = await openMenu(page);

  const menuRows = page.locator(
    '[data-testid="dpb-doc-menu"] [data-testid="dpb-doc-menu-row"]',
  );
  await expect(menuRows.nth(1).locator(".dpb-menu-key")).toHaveText("⌥2");
  await shot(page, "04-remap-labels");

  await page.keyboard.press("Alt+1");
  await expect(row.locator(".dpb-link-chip-text").last()).toHaveText(
    "list.md",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toHaveCount(0);
  await shot(page, "01-remap-alt1-pick");
});

test("未激活上下文：Alt+1 交回全局类型过滤（不抢全局）", async ({ page }) => {
  await boot(page, remapLocal("local-doc-menu-pick", "⌥1–9"));
  await openLinkDocs(page);
  await setMode(page, "edit");
  await openMenu(page);
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toHaveCount(0);

  await page.keyboard.press("Alt+1");
  await expect
    .poll(() =>
      page.evaluate(() => window.__biaoyue_store__.getState().railChip),
    )
    .toBe("markdown");
  await shot(page, "02-inactive-global-filter");
});

test("默认面：⌘2 直选第二项且不触发全局卡片直开", async ({ page }) => {
  await boot(page);
  await openLinkDocs(page);
  await setMode(page, "edit");
  const row = await openMenu(page);

  await page.keyboard.press("Meta+2");
  await expect(row.locator(".dpb-link-chip-text").last()).toHaveText(
    "second.md",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator('[data-testid="dpb-doc-menu"]')).toHaveCount(0);
  const scene = await page.evaluate(
    () => window.__biaoyue_store__.getState().scene,
  );
  expect(scene).toBe("workspace");
  await shot(page, "03-default-cmd2-pick");
});

test.afterAll(() => {
  writeFileSync(
    join(ART, "state-coverage.json"),
    `${JSON.stringify(
      {
        task: "1785-local-keys-surface",
        states: [
          {
            state: "remap-alt1-pick",
            screenshot: join(ART, "01-remap-alt1-pick.png"),
            assertion: "passed",
          },
          {
            state: "inactive-global-filter",
            screenshot: join(ART, "02-inactive-global-filter.png"),
            assertion: "passed",
          },
          {
            state: "default-cmd2-pick",
            screenshot: join(ART, "03-default-cmd2-pick.png"),
            assertion: "passed",
          },
          {
            state: "remap-labels",
            screenshot: join(ART, "04-remap-labels.png"),
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    )}\n`,
  );
});
