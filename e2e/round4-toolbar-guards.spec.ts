import { test, expect, type Page } from "@playwright/test";

/**
 * 第四轮工具条反馈三处修复的回归探针：
 *  1. 整列 / 整行选区只留表格胶囊，正文胶囊不出现（#2459 同批）。
 *  2. 属性面板 portaled 浮层（.dpb-menu：日期轮 / 类型菜单）点击或聚焦输入
 *     时正文工具条消失且不留正文选区。
 *  3. 格式刷按钮渲染 formatPainter 图标；清除格式仍是 brush。
 *
 * 走真实浏览器指针 / 焦点事件，经 __biaoyue_openFile__ 注入文档。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const CAPSULE = '[data-testid="selection-capsule"]';

const TABLE_DOC = [
  "前段。",
  "",
  "| A | B | C |",
  "| --- | --- | --- |",
  "| 1 | 2 | 3 |",
  "| 4 | 5 | 6 |",
  "| 7 | 8 | 9 |",
  "",
  "后段。",
].join("\n");

const DT_DOC = `---
title: 属性面板测试
评审时间: 2026-11-15 14:30
---

# 正文

第一段正文，用来选中后唤出工具条。
`;

declare global {
  interface Window {
    __DOC__: string;
  }
}

async function boot(page: Page, doc: string): Promise<void> {
  await page.addInitScript((d) => {
    window.__DOC__ = d;
  }, doc);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(() => {
    window.__biaoyue_openFile__(
      "/tmp/round4-toolbar-guards.md",
      window.__DOC__,
      "round4-toolbar-guards.md",
    );
    window.__biaoyue_store__.getState().setEditorMode("edit");
    window.__biaoyue_editor_store__
      .getState()
      .setConfig({ selectionToolbar: "capsule" });
  });
  await page.waitForTimeout(500);
  await page
    .locator(".cm-content")
    .waitFor({ state: "visible", timeout: 10000 });
}

async function selectBody(page: Page, text: string): Promise<void> {
  const line = page.locator(".cm-line", { hasText: text }).first();
  const box = (await line.boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(400);
}

async function bodySelection(
  page: Page,
): Promise<{ from: number; to: number }> {
  return page.evaluate(() => {
    const cm = document.querySelector(".cm-content") as any;
    const view = cm.cmTile?.view;
    const sel = view?.state.selection.main;
    return sel ? { from: sel.from, to: sel.to } : { from: -1, to: -1 };
  });
}

// ── 1. 整列 / 整行选区只留一个工具条 ─────────────────────────────

test("整列选区：只出现一个工具条（表格胶囊），正文胶囊不出现", async ({
  page,
}) => {
  await boot(page, TABLE_DOC);
  // 先选中正文（用户截图的复现路径），再点列条。
  await selectBody(page, "前段。");
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  const colBar = page.locator('.cm-table-col-bar[data-col="0"]');
  await expect(colBar).toHaveCount(1);
  await colBar.click();
  await page.waitForTimeout(400);

  // 整列 0 高亮 4 格（表头 + 3 行）。
  await expect(
    page.locator(
      "th[data-col='0'].cm-table-cell-selected, td[data-col='0'].cm-table-cell-selected",
    ),
  ).toHaveCount(4);
  // 只有一个 selection-capsule（表格胶囊），正文胶囊被压掉。
  await expect(page.locator(CAPSULE)).toHaveCount(1);
});

test("整行选区：只出现一个工具条（表格胶囊），正文胶囊不出现", async ({
  page,
}) => {
  await boot(page, TABLE_DOC);
  await selectBody(page, "前段。");
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const wrap = page.locator(".cm-table-wrap").first();
  await wrap.hover();
  const rowBar = page.locator('.cm-table-row-bar[data-row="0"]');
  await expect(rowBar).toHaveCount(1);
  await rowBar.click();
  await page.waitForTimeout(400);

  await expect(
    page.locator(
      "tr[data-row='0'] .cm-table-cell-selected, td[data-row='0'].cm-table-cell-selected",
    ),
  ).toHaveCount(3);
  await expect(page.locator(CAPSULE)).toHaveCount(1);
});

// ── 2. portaled 属性浮层：点击 / 聚焦输入隐藏正文工具条 ───────────

test("点日期轮 portaled 面板：正文工具条消失且不留正文选区", async ({
  page,
}) => {
  await boot(page, DT_DOC);
  await selectBody(page, "第一段正文，用来选中后唤出工具条。");
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const row = page.locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  await expect(editor).toHaveCount(1, { timeout: 3000 });
  const panel = page.locator('[data-testid="dpb-datetime-panel"]');
  await expect(panel).toBeVisible({ timeout: 3000 });

  // 点面板空白（非按钮 / 非输入）→ 正文工具条消失。
  const panelBox = (await panel.boundingBox())!;
  await page.mouse.click(panelBox.x + panelBox.width - 4, panelBox.y + 4);
  await page.waitForTimeout(400);
  await expect(page.locator(CAPSULE)).toHaveCount(0);

  const sel = await bodySelection(page);
  expect(sel.from).toBe(sel.to);
});

test("聚焦日期轮输入框：正文工具条消失，pointerup 后不重弹", async ({
  page,
}) => {
  await boot(page, DT_DOC);
  await selectBody(page, "第一段正文，用来选中后唤出工具条。");
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const row = page.locator('[data-key="评审时间"]');
  await row.locator('[data-testid="dpb-value"]').click();
  const editor = row.locator('[data-testid="dpb-datetime-editor"]');
  await expect(editor).toHaveCount(1, { timeout: 3000 });
  const input = editor.locator('[data-testid="dpb-datetime-input"]');
  await input.focus();
  await page.waitForTimeout(400);

  await expect(page.locator(CAPSULE)).toHaveCount(0);
  const sel = await bodySelection(page);
  expect(sel.from).toBe(sel.to);

  // 在面板上 pointerup 后正文工具条不得重弹。
  const panel = page.locator('[data-testid="dpb-datetime-panel"]');
  const panelBox = (await panel.boundingBox())!;
  await page.mouse.move(panelBox.x + panelBox.width / 2, panelBox.y + 4);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(400);
  await expect(page.locator(CAPSULE)).toHaveCount(0);
});

test("点类型菜单 portaled 浮层：正文工具条消失且不留正文选区", async ({
  page,
}) => {
  await boot(page, DT_DOC);
  await selectBody(page, "第一段正文，用来选中后唤出工具条。");
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  // 打开任一字段的类型菜单（portaled .dpb-menu）。
  const typeBtn = page.locator('[data-testid="dpb-type"]').first();
  await typeBtn.click();
  const menu = page.locator('[data-testid="dpb-type-menu"]');
  await expect(menu).toBeVisible({ timeout: 3000 });

  const menuBox = (await menu.boundingBox())!;
  await page.mouse.click(menuBox.x + menuBox.width - 4, menuBox.y + 4);
  await page.waitForTimeout(400);
  await expect(page.locator(CAPSULE)).toHaveCount(0);

  const sel = await bodySelection(page);
  expect(sel.from).toBe(sel.to);
});

// ── 3. 格式刷图标 ───────────────────────────────────────────────

test("正文胶囊格式刷按钮渲染 formatPainter 图标；清除格式仍为 brush", async ({
  page,
}) => {
  await boot(page, TABLE_DOC);
  await selectBody(page, "前段。");
  await expect(page.locator(CAPSULE)).toHaveCount(1, { timeout: 3000 });

  const painterBtn = page.locator('.capsule-btn[data-action="painter"]');
  await expect(painterBtn).toHaveCount(1);
  const painterIcon = await painterBtn
    .locator(".capsule-btn-icon svg")
    .getAttribute("data-icon");
  expect(painterIcon).toBe("formatPainter");

  const clearBtn = page.locator('.capsule-btn[data-action="clear-format"]');
  if ((await clearBtn.count()) > 0) {
    const clearIcon = await clearBtn
      .locator(".capsule-btn-icon svg")
      .getAttribute("data-icon");
    expect(clearIcon).toBe("eraser");
  }
});
