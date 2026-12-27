import { test, expect, type Page } from "@playwright/test";

/**
 * 保存按钮宽度稳定不抖动（excalidraw-editor-3 1.8 / A-8.1、#3261）。
 *
 * 断言（功能语言）：
 * - 编辑态点「保存」进入「保存中…」时，按钮盒宽变化 ≤1px（不向左拉长回弹）；
 * - 两态文案可读（「保存」→「保存中…」→「保存」）；
 * - 保存最终成功，按钮仍在，编辑态保留，磁盘字节已更新。
 *
 * 中间态可观察性：mock 的 save_excalidraw_document 立即返回，真实保存中态
 * 只有一帧。这里在浏览器内 hook invoke，对该命令延迟 300ms 再转调原实现，
 * 使「保存中…」态可被真实点击捕获（非伪造定时器）。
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

function saveButton(page: Page) {
  return page.getByTestId("excalidraw-save");
}

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas).toHaveCount(1);
  await expect(canvas.first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(600);
  return canvas.first();
}

test("保存中态按钮盒宽稳定（≤1px）且保存成功（A-8.1）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await delaySaveInvoke(page, 300);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  await enterEdit(page);

  const idleBox = (await saveButton(page).boundingBox())!;
  expect(idleBox).not.toBeNull();
  await expect(saveButton(page)).toHaveText("保存");

  const shaBefore = await diskSha(page);
  const callsBefore = await saveCalls(page);

  // 真实点击保存：进入保存中态（invoke 延迟 300ms，足够捕获中间态）。
  await saveButton(page).click();
  await expect(saveButton(page)).toHaveText("保存中…");
  const savingBox = (await saveButton(page).boundingBox())!;
  expect(savingBox).not.toBeNull();

  // 核心断言：两态盒宽差 ≤1px（不向左拉长回弹）。
  expect(Math.abs(savingBox.width - idleBox.width)).toBeLessThanOrEqual(1);

  // 保存完成：回到「保存」，调用数 +1，磁盘 SHA 变化，编辑态保留。
  await expect(saveButton(page)).toHaveText("保存", { timeout: 3000 });
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(callsBefore + 1);
  expect(await diskSha(page)).not.toBe(shaBefore);
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await expect(saveButton(page)).toBeVisible();

  // 保存后盒宽回到 idle 值（仍 ≤1px 差）。
  const afterBox = (await saveButton(page).boundingBox())!;
  expect(Math.abs(afterBox.width - idleBox.width)).toBeLessThanOrEqual(1);
});
