import { test, expect, type Page } from "@playwright/test";
import {
  clickMenuEdit,
  menuActionItem,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";

/**
 * 编辑态菜单「保存」项保存中态稳定（excalidraw-editor-4 1.5 / A-5.1、#3296；
 * excalidraw-editor-6 1.2 保存入口移入菜单后改写）。
 *
 * 断言（功能语言）：
 * - 编辑态展开官方菜单点「保存」进入保存中态时，菜单项盒宽变化 ≤1px（不抖动）；
 * - 保存中菜单项禁用 + 文案「保存中…」；保存完成后回到「保存」；
 * - 保存中重复点击不再触发新的保存（调用数只 +1）；
 * - 保存成功后回到 idle，磁盘字节已更新；
 * - 错误路径仍出现可读告警。
 *
 * 中间态可观察性：mock 的 save_excalidraw_document 立即返回，真实保存中态
 * 只有一帧。这里在浏览器内 hook invoke，对该命令延迟 300ms 再转调原实现，
 * 使保存中态可被真实点击捕获（非伪造定时器）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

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
  await page.waitForTimeout(300);
}

/** 让 save_excalidraw_document 延迟 300ms 返回，使保存中态可被观察。 */
async function delaySaveInvoke(page: Page, ms: number) {
  await page.addInitScript((delay) => {
    const w = window as unknown as Record<string, unknown>;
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
    w.__biaoyue_save_delay_ms__ = delay;
  }, ms);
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

async function enterEdit(page: Page) {
  await clickMenuEdit(page);
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas).toHaveCount(1);
  await expect(canvas.first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
  await page.waitForTimeout(600);
  return canvas.first();
}

test("保存中菜单项盒宽稳定（≤1px）、文案「保存中…」且禁用（A-5.1 / A-2.2）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await delaySaveInvoke(page, 300);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  await enterEdit(page);

  const menu = await openExcalidrawMainMenu(page);
  const save = menuActionItem(menu, "保存");
  await expect(save).toHaveCount(1);
  const idleBox = (await save.boundingBox())!;
  expect(idleBox).not.toBeNull();

  const shaBefore = await diskSha(page);
  const callsBefore = await saveCalls(page);

  // 真实点击保存：进入保存中态（invoke 延迟 300ms，足够捕获中间态）。
  // 官方 onSelect 会关闭菜单，保存中态需重新展开菜单断言。
  await save.click();

  const menuSaving = await openExcalidrawMainMenu(page);
  const saving = menuActionItem(menuSaving, "保存中…");
  await expect(saving).toHaveCount(1);
  await expect(saving).toBeDisabled();
  const savingBox = (await saving.boundingBox())!;
  expect(savingBox).not.toBeNull();

  // 核心断言：两态盒宽差 ≤1px（菜单布局不抖动）。
  expect(Math.abs(savingBox.width - idleBox.width)).toBeLessThanOrEqual(1);

  // 保存中重复点击不触发新的保存（菜单项禁用，调用数不增）。
  const callsDuringSaving = await saveCalls(page);
  await saving.click({ force: true }).catch(() => {});
  expect(await saveCalls(page)).toBe(callsDuringSaving);

  // 保存完成：回到「保存」，调用数 +1，磁盘 SHA 变化，编辑态保留。
  await expect(menuActionItem(menuSaving, "保存")).toHaveCount(1, {
    timeout: 3000,
  });
  await expect(menuActionItem(menuSaving, "保存中…")).toHaveCount(0);
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(
    callsBefore + 1,
  );
  expect(await diskSha(page)).not.toBe(shaBefore);
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);

  // 保存后盒宽回到 idle 值（仍 ≤1px 差）。
  const afterBox = (await menuActionItem(menuSaving, "保存").boundingBox())!;
  expect(Math.abs(afterBox.width - idleBox.width)).toBeLessThanOrEqual(1);
});

test("保存失败：仍出现可读告警，菜单项回到「保存」且宽度不变（A-5.1 / A-2.2）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // 让保存命令抛错，验证错误路径告警不变。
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
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  await enterEdit(page);

  const menu = await openExcalidrawMainMenu(page);
  const save = menuActionItem(menu, "保存");
  const idleBox = (await save.boundingBox())!;
  await save.click();

  await expect(page.getByTestId("excalidraw-editor-alert")).toBeVisible({
    timeout: 3000,
  });
  // 点击后菜单已关闭，重新展开断言保存项回到「保存」且宽度不变。
  const menuAfter = await openExcalidrawMainMenu(page);
  await expect(menuActionItem(menuAfter, "保存")).toHaveCount(1);
  const afterBox = (await menuActionItem(menuAfter, "保存").boundingBox())!;
  expect(Math.abs(afterBox.width - idleBox.width)).toBeLessThanOrEqual(1);
});
