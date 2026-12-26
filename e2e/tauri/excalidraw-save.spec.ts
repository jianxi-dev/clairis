import { test, expect, type Page } from "@playwright/test";

/**
 * Excalidraw 手动保存闭环（excalidraw-editor 1.2 / A-2.1、A-2.2）。
 *
 * 断言：
 * - 进入编辑态画一个矩形后按 ⌘S：保存命令调用数 1，落盘内容元素数 +1；
 *   等过自动保存窗口（2s）后调用数仍是 1（编辑态不自动保存）；
 * - 外部改写磁盘后保存：出现可读冲突提示，编辑态保留，磁盘字节未被覆盖；
 * - 编辑后点「取消」：保存调用数 0，磁盘 SHA 不变，回只读预览。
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

async function saveCalls(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_save_calls__?: unknown[] })
        .__biaoyue_excalidraw_save_calls__?.length ?? 0,
  );
}

async function diskText(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_disk__?: string | null })
        .__biaoyue_excalidraw_disk__ ?? null,
  );
}

async function diskSha(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_disk_sha__?: string | null })
        .__biaoyue_excalidraw_disk_sha__ ?? null,
  );
}

async function readCalls(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_read_calls__?: number })
        .__biaoyue_excalidraw_read_calls__ ?? 0,
  );
}

function host(page: Page) {
  return page.getByTestId("excalidraw-editor-host");
}

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  // 交互层是 interactive canvas；并断言其唯一，避免 keep-alive 累积的只读
  // 视图 canvas 被 .first() 误选（拖拽会画进只读视图）。
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas).toHaveCount(1);
  await expect(canvas.first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  return canvas.first();
}

async function drawRectangle(
  page: Page,
  canvas: ReturnType<typeof page.locator>,
) {
  const tool = page.getByTestId("toolbar-rectangle");
  if (await tool.count()) {
    await tool.first().evaluate((el) => {
      const label = el.closest("label") ?? (el as HTMLElement);
      (label as HTMLElement).click();
    });
  } else {
    await page.keyboard.press("2");
  }
  await page.waitForTimeout(200);
  const box = (await canvas.boundingBox())!;
  expect(box.width).toBeGreaterThan(50);
  expect(box.height).toBeGreaterThan(50);
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.55);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, {
    steps: 8,
  });
  // 官方 pointermove 走 rAF 节流：松手前等一帧让最后一次位移提交，否则新元素
  // 宽高仍是 0，松手时被官方静默丢弃（captureUpdate: NEVER，连 dirty 都不报）。
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await page.mouse.up();
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
}

test("⌘S 保存：元素 +1、调用数 1、跳过自动保存（A-2.1）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  const canvas = await enterEdit(page);
  // 刚进编辑态（未交互）不得误标 dirty（restore 规范化产生的 onChange 不算改）。
  await expect(host(page)).toHaveAttribute("data-dirty", "false");
  const readsBefore = await readCalls(page);
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  // 等过 2s 自动保存窗口：编辑态不自动保存，保存命令调用数严格为 0。
  await page.waitForTimeout(2300);
  expect(await saveCalls(page)).toBe(0);

  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(1);

  const saved = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_excalidraw_save_calls__: { content: string }[];
        }
      ).__biaoyue_excalidraw_save_calls__.at(-1)?.content,
  );
  const parsed = JSON.parse(saved as string) as { elements: unknown[] };
  expect(parsed.elements.length).toBe(5);
  const firstDisk = await diskSha(page);

  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  expect(await readCalls(page)).toBe(readsBefore);

  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(2);
  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");
  await expect(page.getByTestId("excalidraw-editor-alert")).toHaveCount(0);
  const secondBase = await page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_excalidraw_save_calls__: { baseSha256?: string }[];
        }
      ).__biaoyue_excalidraw_save_calls__.at(-1)?.baseSha256,
  );
  expect(secondBase).toBe(firstDisk);

  await page.waitForTimeout(2300);
  expect(await saveCalls(page)).toBe(2);

  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(host(page)).toHaveCount(0);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect
    .poll(() => readCalls(page), { timeout: 3000 })
    .toBeGreaterThan(readsBefore);
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(1);
});

test("外部改写后保存：冲突提示、不覆盖、保留编辑态（A-2.2）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  const canvas = await enterEdit(page);
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  // 模拟外部改写磁盘（读取源码之后）。
  const externalText = JSON.stringify({
    type: "excalidraw",
    elements: [],
  });
  await page.evaluate((text) => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_excalidraw_disk__ = text;
  }, externalText);

  const before = await saveCalls(page);
  await page.getByTestId("excalidraw-save").click();
  await expect(page.getByTestId("excalidraw-editor-alert")).toBeVisible({
    timeout: 3000,
  });
  await expect(page.getByTestId("excalidraw-editor-alert")).toContainText(
    "外部修改",
  );

  // 冲突时保存请求已发出（调用数 +1），但后端拒绝写盘：磁盘仍是外部版本。
  await page.waitForTimeout(500);
  expect(await saveCalls(page)).toBe(before + 1);
  const disk = await diskText(page);
  expect(disk).toBe(externalText);
  expect(JSON.parse(disk as string).elements).toEqual([]);
  // 编辑态保留且仍为 dirty。
  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
});

test("取消：不写盘、磁盘 SHA 不变、回只读预览", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  const canvas = await enterEdit(page);
  // 进入编辑触发 read_excalidraw_source，磁盘基线由此建立。
  const shaBefore = await diskSha(page);
  expect(shaBefore).not.toBeNull();
  const readsBefore = await readCalls(page);
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  await page.getByTestId("excalidraw-cancel-edit").click();
  await expect(host(page)).toHaveCount(0);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect
    .poll(() => readCalls(page), { timeout: 3000 })
    .toBeGreaterThan(readsBefore);

  expect(await saveCalls(page)).toBe(0);
  expect(await diskSha(page)).toBe(shaBefore);
});
