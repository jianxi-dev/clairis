import { test, expect, type Locator, type Page } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * 文档属性默认显隐策略（#2450 / #2719）。
 *
 * 仅托管日期 / 无用户字段的文档默认折叠 + 自动隐藏：不渲染面板，只留滑入哨兵；
 * 鼠标滑入面板区域显现（折叠标题行 + 倒三角），滑出隐藏。有用户字段的文档
 * 默认展开且不隐藏。手动展开 / 折叠写标记，切预览 ↔ 编辑模式不覆盖；标记按
 * 文档记忆，切换文档互不影响。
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

test("仅托管日期：默认自动隐藏，滑入显现折叠标题行", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2450-dates.md");
  await setMode(page, "edit");

  // 默认自动隐藏：面板不渲染，哨兵占位。
  await expect(panel(page)).toHaveCount(0);
  await expect(revealZone(page)).toHaveCount(1);
  await record(page, "01-dates-autohidden");

  // 滑入哨兵：面板显现，折叠标题行可见、字段体不渲染。
  await revealZone(page).hover();
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator(".dpb-b-title")).toHaveCount(1);
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(0);
  await expect(
    panel(page).locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "false");
  await record(page, "02-dates-revealed-collapsed");

  // 点倒三角展开：字段体出现，托管日期可见。
  await panel(page).locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);
  await expect(
    panel(page).locator('[data-testid="dpb-managed-dates"]'),
  ).toBeVisible();
  await expect(
    panel(page).locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "true");
  await record(page, "03-dates-expanded");
});

test("无用户字段：默认自动隐藏，滑入显现后可展开", async ({ page }) => {
  await openDoc(page, EMPTY_DOC, "/Users/test/2450-empty.md");
  await setMode(page, "edit");
  await expect(panel(page)).toHaveCount(0);
  await expect(revealZone(page)).toHaveCount(1);

  await revealZone(page).hover();
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(0);
  await expect(
    panel(page).locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "false");

  await panel(page).locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);
});

test("有用户字段：默认展开（非折叠、不隐藏）", async ({ page }) => {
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

test("手动展开后切预览 / 编辑模式仍展开", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2450-manual.md");
  await setMode(page, "edit");
  await expect(panel(page)).toHaveCount(0);

  // 滑入显现 → 手动展开，写入「手动展开」标记。
  await revealZone(page).hover();
  const tri = panel(page).locator('[data-testid="dpb-fold-triangle"]');
  await tri.click();
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);

  // 切预览：面板保持可见、展开。
  await setMode(page, "preview");
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);
  await record(page, "05-manual-preview-expanded");

  // 切回编辑：仍展开。
  await setMode(page, "edit");
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);
  await record(page, "06-manual-edit-expanded");
});

test("预览态：仅托管日期同样默认自动隐藏 + 可展开", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2450-preview-dates.md");
  await setMode(page, "preview");
  await expect(panel(page)).toHaveCount(0);
  await expect(revealZone(page)).toHaveCount(1);

  await revealZone(page).hover();
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(0);
  await expect(
    panel(page).locator('[data-testid="dpb-fold-triangle"]'),
  ).toHaveAttribute("aria-expanded", "false");

  await panel(page).locator('[data-testid="dpb-fold-triangle"]').click();
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);
});

test("切换文档按新文档字段数重新判定", async ({ page }) => {
  await openDoc(page, DATES_DOC, "/Users/test/2450-switch-dates.md");
  await setMode(page, "edit");
  await expect(panel(page)).toHaveCount(0);

  await openDoc(page, USER_DOC, "/Users/test/2450-switch-user.md");
  await expect(panel(page)).toHaveCount(1);
  await expect(panel(page).locator(".dpb-b-body")).toHaveCount(1);

  await openDoc(page, DATES_DOC, "/Users/test/2450-switch-dates-2.md");
  await expect(panel(page)).toHaveCount(0);
});
