import { test, expect, type Page } from "@playwright/test";
import {
  clickEditorMenuItem,
  clickMenuEdit,
  menuActionItem,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";

/**
 * 编辑态「取消 / 保存 / 退出编辑」移入官方菜单顶部前三项（excalidraw-editor-6 1.2 / A-2.1、A-2.2、A-2.3、#3323）。
 *
 * 断言（功能语言）：
 * - 编辑态展开画布左上角官方汉堡菜单：顶部前三项依次为带 svg 图标的「取消」「保存」「退出编辑」；
 * - 点「取消」/「退出编辑」退出回预览（编辑宿主 = 0、只读宿主 = 1）；
 * - 点「保存」触发保存写盘（保存调用 +1、磁盘 sha 变化）并留在编辑态；
 * - 保存中菜单项禁用 + 文案「保存中…」，菜单布局不抖动；
 * - 保存错误告警在画布上方（excalidraw-editor-alert = 1）；
 * - 顶部整条工具条（toolbar / title / actions）数量 = 0；
 * - 官方「帮助」项 ≥1；
 * - 零真实 console error（既有 asset 协议噪声过滤）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SCENE = {
  elements: [
    {
      id: "rect-1",
      kind: "rectangle",
      x: 20,
      y: 20,
      width: 120,
      height: 60,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      text: null,
      fontSize: null,
      points: [],
    },
  ],
  diagnostics: [],
};

const DEFAULT_SCENE = `
  window.__biaoyue_excalidraw_scene__ = ${JSON.stringify(SCENE)};
`;

function isKnownNoise(text: string): boolean {
  return text.includes("ERR_UNKNOWN_URL_SCHEME");
}

async function openFile(page: Page, filePath: string) {
  await page.evaluate((p) => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (
          path: string,
          content: string,
          title: string,
        ) => void;
      }
    ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
  }, filePath);
  await page.waitForTimeout(400);
}

async function enterEdit(page: Page) {
  await clickMenuEdit(page);
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas).toHaveCount(1);
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
  await page.waitForTimeout(600);
  return canvas.first();
}

async function saveCalls(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_save_calls__?: unknown[] })
        .__biaoyue_excalidraw_save_calls__?.length ?? 0,
  );
}

async function diskSha(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_disk_sha__?: string | null })
        .__biaoyue_excalidraw_disk_sha__ ?? null,
  );
}

/** 让 save_excalidraw_document 延迟返回，使保存中态可被观察。 */
async function delaySaveInvoke(page: Page, ms: number) {
  await page.addInitScript((delay) => {
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args?: unknown) => unknown;
        };
      }
    ).__TAURI_INTERNALS__;
    const original = internals.invoke;
    internals.invoke = function (cmd: string, args?: unknown) {
      if (cmd === "save_excalidraw_document") {
        return new Promise((resolve) => {
          setTimeout(() => resolve(original.call(internals, cmd, args)), delay);
        });
      }
      return original.call(internals, cmd, args);
    };
  }, ms);
}

/** 让 save_excalidraw_document 抛错，验证错误路径告警。 */
async function failSaveInvoke(page: Page) {
  await page.addInitScript(() => {
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args?: unknown) => unknown;
        };
      }
    ).__TAURI_INTERNALS__;
    const original = internals.invoke;
    internals.invoke = function (cmd: string, args?: unknown) {
      if (cmd === "save_excalidraw_document") {
        return Promise.reject(new Error("boom"));
      }
      return original.call(internals, cmd, args);
    };
  });
}

test("编辑态菜单顶部前三项依次为带图标的「取消」「保存」「退出编辑」，顶部工具条移除（A-2.1 / A-2.3）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/edit-menu-actions.excalidraw");
  await enterEdit(page);

  // 顶部整条工具条移除。
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(0);
  await expect(page.locator(".excalidraw-editor-title")).toHaveCount(0);
  await expect(page.locator(".excalidraw-editor-actions")).toHaveCount(0);

  // 展开官方菜单：顶部三项顺序 / 文案 / 图标。
  const menu = await openExcalidrawMainMenu(page);
  const cancel = menuActionItem(menu, "取消");
  const save = menuActionItem(menu, "保存");
  const exit = menuActionItem(menu, "退出编辑");
  await expect(cancel).toHaveCount(1);
  await expect(save).toHaveCount(1);
  await expect(exit).toHaveCount(1);
  await expect(cancel.locator("svg")).toHaveCount(1);
  await expect(save.locator("svg")).toHaveCount(1);
  await expect(exit.locator("svg")).toHaveCount(1);

  // 顺序：三项在菜单项序列中的相对位置递增。
  const items = menu.locator(".dropdown-menu-item");
  const total = await items.count();
  const cancelIdx = await items.evaluateAll((els, label) => {
    const norm = (t: string) => t.replace(/\s+/g, "");
    return els.findIndex((el) => norm(el.textContent ?? "") === label);
  }, "取消");
  const saveIdx = await items.evaluateAll((els, label) => {
    const norm = (t: string) => t.replace(/\s+/g, "");
    return els.findIndex((el) => norm(el.textContent ?? "") === label);
  }, "保存");
  const exitIdx = await items.evaluateAll((els, label) => {
    const norm = (t: string) => t.replace(/\s+/g, "");
    return els.findIndex((el) => norm(el.textContent ?? "") === label);
  }, "退出编辑");
  expect(cancelIdx).toBeGreaterThanOrEqual(0);
  expect(saveIdx).toBe(cancelIdx + 1);
  expect(exitIdx).toBe(saveIdx + 1);
  expect(total).toBeGreaterThanOrEqual(3);

  // 官方菜单其余项保留：帮助项 ≥1。
  await expect(menu.getByTestId("help-menu-item")).toHaveCount(1);

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});

test("菜单「取消」/「退出编辑」退出回预览，点「保存」写盘并留在编辑态（A-2.1 / A-2.2）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/edit-menu-save.excalidraw");
  await enterEdit(page);

  // 保存：调用 +1、磁盘 sha 变化、留在编辑态。
  const shaBefore = await diskSha(page);
  const callsBefore = await saveCalls(page);
  await clickEditorMenuItem(page, "保存");
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(callsBefore + 1);
  await expect.poll(() => diskSha(page), { timeout: 3000 }).not.toBe(shaBefore);
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);

  // 退出编辑：回预览。
  await clickEditorMenuItem(page, "退出编辑");
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-readonly-host")).toHaveCount(1);

  // 再进编辑，取消：同样回预览。
  await enterEdit(page);
  await clickEditorMenuItem(page, "取消");
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-readonly-host")).toHaveCount(1);
});

test("保存中菜单项禁用 + 文案「保存中…」，菜单布局不抖动（A-2.2）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await delaySaveInvoke(page, 300);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/edit-menu-saving.excalidraw");
  await enterEdit(page);

  const menu = await openExcalidrawMainMenu(page);
  const save = menuActionItem(menu, "保存");
  await expect(save).toHaveCount(1);
  const idleBox = (await save.boundingBox())!;
  expect(idleBox).not.toBeNull();

  // 点击「保存」触发保存（官方 onSelect 会关闭菜单）。
  await save.click();

  // 保存中：重新展开菜单，断言保存项禁用 + 文案「保存中…」。
  const menuSaving = await openExcalidrawMainMenu(page);
  const saving = menuActionItem(menuSaving, "保存中…");
  await expect(saving).toHaveCount(1);
  await expect(saving).toBeDisabled();
  const savingBox = (await saving.boundingBox())!;
  expect(savingBox).not.toBeNull();

  // 保存中态不引起菜单布局抖动：盒宽差 ≤1px。
  expect(Math.abs(savingBox.width - idleBox.width)).toBeLessThanOrEqual(1);

  // 保存完成：回到「保存」，可再点。
  await expect(menuActionItem(menuSaving, "保存")).toHaveCount(1, {
    timeout: 3000,
  });
  await expect(menuActionItem(menuSaving, "保存中…")).toHaveCount(0);
});

test("保存错误：告警在画布上方（excalidraw-editor-alert = 1）（A-2.2）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await failSaveInvoke(page);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/edit-menu-error.excalidraw");
  await enterEdit(page);

  await clickEditorMenuItem(page, "保存");
  await expect(page.getByTestId("excalidraw-editor-alert")).toHaveCount(1, {
    timeout: 3000,
  });
  await expect(page.getByTestId("excalidraw-editor-alert")).toBeVisible();
  // 编辑态保留。
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
});
