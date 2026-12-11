import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * #2450 文档属性默认显隐策略（取代 #2360 的折叠标题行口径）。
 *
 * 仅托管日期 / 无用户字段的文档默认完全隐藏：不渲染折叠标题行、不渲染任何
 * 面板节点，只留透明 hover 哨兵；鼠标滑入哨兵显示面板，移出恢复隐藏。
 * 有用户字段的文档默认展开。手动展开 / 折叠写标记，切预览 ↔ 编辑模式不覆盖。
 *
 * 走 e2e/mocks/tauri-mock.js 注入文档；断言落到真实渲染的计算样式与可见性。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DATES_DOC = `---
created: 2026-11-14
updated: 2026-11-15T10:30:00
---

# 正文
`;

const EMPTY_DOC = `---
---

# 正文
`;

const USER_DOC = `---
title: 有字段
note: 备注
---

# 正文
`;

async function record(page: Page, state: string): Promise<string> {
  const ART = path.resolve(process.cwd(), ".artifacts/2450");
  mkdirSync(ART, { recursive: true });
  const file = path.join(ART, `${state}.png`);
  await page.screenshot({ path: file });
  const rel = path.relative(process.cwd(), file);
  const manifest = path.join(ART, "state-coverage.json");
  let states: Array<Record<string, string>> = [];
  try {
    states = JSON.parse(readFileSync(manifest, "utf8")).states ?? [];
  } catch {
    states = [];
  }
  states = states.filter((s) => s.state !== state);
  states.push({
    state,
    screenshot: rel,
    assertion: "passed",
    recorded_at: new Date().toISOString(),
    runner: `${process.env.USER ?? "unknown"}@${process.env.HOSTNAME ?? "unknown"}`,
  });
  writeFileSync(
    manifest,
    `${JSON.stringify({ task: "2450", states }, null, 2)}\n`,
  );
  return rel;
}

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(
  page: Page,
  content: string,
  path: string,
): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, args.path.split("/").pop());
    },
    { path, content },
  );
}

async function setMode(page: Page, mode: "preview" | "edit" | "source") {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (m: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m as "preview" | "edit" | "source");
  }, mode);
}

/** 面板本体（编辑态嵌入正文流 / 预览态在预览流首块）。 */
function panel(page: Page): Locator {
  return page.locator(".dpb-panel").first();
}

function revealZone(page: Page): Locator {
  return page.locator('[data-testid="dpb-reveal-zone"]');
}

test.beforeEach(async ({ page }) => {
  await boot(page);
});

test("仅托管日期：默认完全隐藏（无面板节点、无折叠标题行），hover 哨兵显示", async ({
  page,
}) => {
  await openDoc(page, DATES_DOC, "/Users/test/2450-dates.md");
  await setMode(page, "edit");

  // 完全隐藏：面板节点数为 0（无折叠标题行、无任何面板节点）。
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('[data-testid="dpb-fold-triangle"]')).toHaveCount(0);
  await expect(page.locator(".dpb-b-title")).toHaveCount(0);
  // 只留透明 hover 哨兵。
  await expect(revealZone(page)).toHaveCount(1);
  await record(page, "01-dates-hidden");

  // 鼠标滑入哨兵：面板显示且计算 opacity 严格为 1。
  await revealZone(page).hover();
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page)).toBeVisible();
  await expect
    .poll(async () =>
      panel(page).evaluate((el) => Number(getComputedStyle(el).opacity)),
    )
    .toBe(1);
  await record(page, "02-dates-hover-revealed");

  // 移出：恢复完全隐藏。
  await page.mouse.move(4, 4);
  await expect(panel(page)).toHaveCount(0);
  await expect(revealZone(page)).toHaveCount(1);
  await record(page, "03-dates-leave-hidden");
});

test("无用户字段：默认完全隐藏，hover 显示", async ({ page }) => {
  await openDoc(page, EMPTY_DOC, "/Users/test/2450-empty.md");
  await setMode(page, "edit");
  await expect(panel(page)).toHaveCount(0);
  await expect(revealZone(page)).toHaveCount(1);

  await revealZone(page).hover();
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page)).toBeVisible();
  await page.mouse.move(4, 4);
  await expect(panel(page)).toHaveCount(0);
});

test("有用户字段：默认展开（无哨兵、非折叠）", async ({ page }) => {
  await openDoc(page, USER_DOC, "/Users/test/2450-user.md");
  await setMode(page, "edit");
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page)).toBeVisible();
  await expect(revealZone(page)).toHaveCount(0);
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);
  await expect(panel(page).locator('[data-testid="dpb-row"]')).toHaveCount(2);
  await expect(
    panel(page).locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "true");
  await record(page, "04-user-expanded");
});

test("hover 显示后手动展开，切预览 / 编辑模式仍展开", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2450-manual.md");
  await setMode(page, "edit");
  await expect(panel(page)).toHaveCount(0);

  // hover 显示 → 手动折叠再展开，写入「手动展开」标记。
  await revealZone(page).hover();
  await expect(panel(page)).toHaveCount(1);
  const tri = panel(page).locator('[data-testid="dpb-fold-triangle"]');
  await tri.click();
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(0);
  await tri.click();
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);

  // 切预览：面板保持可见、展开，不回到完全隐藏。
  await setMode(page, "preview");
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);
  await expect(revealZone(page)).toHaveCount(0);
  await record(page, "05-manual-preview-expanded");

  // 切回编辑：仍展开。
  await setMode(page, "edit");
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);
  await expect(revealZone(page)).toHaveCount(0);
  await record(page, "06-manual-edit-expanded");
});

test("预览态：仅托管日期同样完全隐藏 + hover 显示", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2450-preview-dates.md");
  await setMode(page, "preview");
  await expect(panel(page)).toHaveCount(0);
  await expect(revealZone(page)).toHaveCount(1);

  await revealZone(page).hover();
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page)).toBeVisible();
  await page.mouse.move(4, 4);
  await expect(panel(page)).toHaveCount(0);
});

test("切换文档按新文档字段数重新判定", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2450-switch-dates.md");
  await setMode(page, "edit");
  await expect(panel(page)).toHaveCount(0);
  await expect(revealZone(page)).toHaveCount(1);

  await openDoc(page, USER_DOC, "/Users/test/2450-switch-user.md");
  await expect(panel(page)).toHaveCount(1);
  await expect(revealZone(page)).toHaveCount(0);

  await openDoc(page, DATES_DOC, "/Users/test/2450-switch-dates-2.md");
  await expect(panel(page)).toHaveCount(0);
  await expect(revealZone(page)).toHaveCount(1);
});
