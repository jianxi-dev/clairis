import { test, expect, type Page } from "@playwright/test";

/**
 * 撤销/重做快捷键（excalidraw-editor 1.6 / D7）。
 *
 * 断言：
 * - excalidraw 编辑态画矩形后 Ctrl+Z / Cmd+Z 撤销（官方历史栈回退，
 *   撤销按钮转 disabled），Ctrl/Cmd+Shift+Z 重做（恢复）；焦点仍在画布；
 * - App 全局 ⌘Z 处理器不劫持 excalidraw 编辑态（不抢焦点给别的编辑器）；
 * - md 编辑器 Cmd+Z / Cmd+Shift+Z 撤销重做生效，Ctrl 变体保持。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function openFile(page: Page, filePath: string, content = "") {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, c, p.split("/").pop() ?? p);
    },
    [filePath, content],
  );
  await page.waitForTimeout(300);
}

async function enterExcalidrawEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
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
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.55);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, {
    steps: 8,
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await page.mouse.up();
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
}

function host(page: Page) {
  return page.getByTestId("excalidraw-editor-host");
}

/** 官方撤销按钮的 disabled 态：历史栈空即 disabled。画元素后转可用，撤销后回 disabled。 */
function undoDisabled(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const btn = document.querySelector(
      '[data-testid="button-undo"]',
    ) as HTMLButtonElement | null;
    return btn?.disabled ?? true;
  });
}

function redoDisabled(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const btn = document.querySelector(
      '[data-testid="button-redo"]',
    ) as HTMLButtonElement | null;
    return btn?.disabled ?? true;
  });
}

test("excalidraw 编辑态：Ctrl/Cmd+Z 撤销、Ctrl/Cmd+Shift+Z 重做，焦点留画布", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  const canvas = await enterExcalidrawEdit(page);
  await canvas.click({ position: { x: 1, y: 1 } });
  // 刚进编辑态未交互：撤销栈空，撤销按钮 disabled。
  await expect.poll(() => undoDisabled(page)).toBe(true);

  await drawRectangle(page, canvas);
  await expect.poll(() => undoDisabled(page)).toBe(false);

  // Ctrl+Z 撤销：官方历史栈回退，撤销按钮转 disabled。
  await page.keyboard.press("Control+z");
  await expect.poll(() => undoDisabled(page)).toBe(true);
  await expect(host(page)).toHaveCount(1);
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);

  // Ctrl+Shift+Z 重做：历史栈恢复，撤销按钮再次可用。
  await page.keyboard.press("Control+Shift+z");
  await expect.poll(() => undoDisabled(page)).toBe(false);

  // macOS 变体：Cmd+Z / Cmd+Shift+Z 同样生效。
  await page.keyboard.press("Meta+z");
  await expect.poll(() => undoDisabled(page)).toBe(true);
  await page.keyboard.press("Meta+Shift+z");
  await expect.poll(() => undoDisabled(page)).toBe(false);

  // 焦点仍在编辑画布（App 全局处理器未抢焦点）。
  const focusInCanvas = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return !!el?.closest?.(".excalidraw");
  });
  expect(focusInCanvas).toBe(true);
  await expect(host(page)).toHaveCount(1);
});

test("md 编辑器：Cmd+Z / Cmd+Shift+Z 撤销重做，Ctrl 变体保持", async ({
  page,
}) => {
  const MOD = process.platform === "darwin" ? "Meta" : "Control";
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__(
      "/tmp/shortcuts-1.6.md",
      "# 标题\n\n第一段正文\n",
      "shortcuts-1.6.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  const content = () =>
    page.evaluate(() => {
      const st = (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              activeTabId: string;
              tabs: Record<string, { content?: string } | undefined>;
            };
          };
        }
      ).__biaoyue_store__.getState();
      return st.tabs[st.activeTabId]?.content ?? "";
    });

  await page.locator(".cm-line").filter({ hasText: "第一段正文" }).click();
  await page.keyboard.type("改");
  await expect.poll(content).toContain("改");

  await page.keyboard.press(`${MOD}+z`);
  await expect.poll(content).not.toContain("改");

  await page.keyboard.press(`${MOD}+Shift+z`);
  await expect.poll(content).toContain("改");

  // mac 上显式再验 Ctrl 变体保持。
  if (process.platform === "darwin") {
    await page.keyboard.press("Control+z");
    await expect.poll(content).not.toContain("改");
    await page.keyboard.press("Control+Shift+z");
    await expect.poll(content).toContain("改");
  }
});
