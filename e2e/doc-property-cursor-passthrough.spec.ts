import { test, expect, type Page } from "@playwright/test";

/**
 * #2414 点面板右侧空白不得让正文出现光标（点击穿透修复）。
 *
 * 面板是 `.cm-content`（contenteditable）的子节点：点击面板空白 / 边缘时，
 * 浏览器原生行为会把焦点与选区送进 contenteditable，CM6 聚焦后画出光标。
 * 修复在面板根拦截空白区 mousedown 的默认行为，正文因此不获得焦点。
 *
 * 判据用 `.cm-editor.cm-focused`（CM6 自绘光标只在聚焦时显示 = 用户看到光标），
 * 不用 `document.activeElement`：点击 contenteditable 后代时浏览器仍会把
 * contentDOM 设为 activeElement，但 CM6 未聚焦，光标并不显示。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DOC = `---
title: 穿透复现
note: 备注
---

# 正文
`;

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
}

async function openDoc(page: Page, content = DOC): Promise<void> {
  await page.evaluate(
    (args) => {
      (
        window as unknown as {
          __biaoyue_openFile__: (p: string, c: string, t?: string) => boolean;
        }
      ).__biaoyue_openFile__(args.path, args.content, args.name);
    },
    { path: "/Users/test/caret-pierce.md", content, name: "caret-pierce.md" },
  );
}

async function setMode(
  page: Page,
  mode: "preview" | "edit" | "source",
): Promise<void> {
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

/** 正文是否聚焦（CM6 聚焦 = 画出光标）。 */
async function editorFocused(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      document.querySelector(".cm-editor")?.classList.contains("cm-focused") ??
      false,
  );
}

async function blurEditor(page: Page): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
}

test.beforeEach(async ({ page }) => {
  await boot(page);
  await openDoc(page);
  await setMode(page, "edit");
  await expect(page.locator(".cm-content > .cm-dpb-embed")).toBeVisible();
});

test("点面板右侧空白：正文不聚焦、无光标", async ({ page }) => {
  const panel = page.locator(".cm-content > .cm-dpb-embed .dpb-panel");
  await expect(panel).toBeVisible();

  await blurEditor(page);
  expect(await editorFocused(page)).toBe(false);

  const box = (await panel.boundingBox())!;
  await page.mouse.click(box.x + box.width - 6, box.y + box.height - 6);

  expect(await editorFocused(page)).toBe(false);
  await expect(page.locator(".cm-editor.cm-focused .cm-cursor")).toHaveCount(0);
});

test("点面板右缘空白：正文不聚焦", async ({ page }) => {
  const panel = page.locator(".cm-content > .cm-dpb-embed .dpb-panel");
  const box = (await panel.boundingBox())!;

  await blurEditor(page);
  expect(await editorFocused(page)).toBe(false);

  await page.mouse.click(box.x + box.width - 3, box.y + 24);

  expect(await editorFocused(page)).toBe(false);
});

test("点字段名仍可改名（拦截不误伤控件）", async ({ page }) => {
  const label = page.locator(
    '.cm-dpb-embed [data-key="note"] [data-testid="dpb-label"]',
  );
  await label.click();
  await expect(
    page.locator(
      '.cm-dpb-embed [data-key="note"] [data-testid="dpb-rename-input"]',
    ),
  ).toBeFocused();
});

test("点字段值仍可进编辑（拦截不误伤控件）", async ({ page }) => {
  const value = page.locator(
    '.cm-dpb-embed [data-key="note"] [data-testid="dpb-value"]',
  );
  await value.click();
  await expect(
    page.locator('.cm-dpb-embed [data-key="note"] [data-testid="dpb-input"]'),
  ).toBeFocused();
});

test("点「更多」→「添加字段」仍开选择区（拦截不误伤控件）", async ({ page }) => {
  await page.locator(".cm-dpb-embed [data-testid='dpb-more']").click();
  await page.locator('[data-testid="dpb-menu-add-field"]').click();
  await expect(
    page.locator(".cm-dpb-embed [data-testid='dpb-field-palette']"),
  ).toBeVisible();
});
