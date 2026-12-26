import { test, expect, type Page } from "@playwright/test";

/**
 * Excalidraw 数据保真与守卫（excalidraw-editor 1.3 / A-3.1）。
 *
 * 断言：
 * - 保存合并保真：原始字符串 source 与 1 个未知顶层字段在写盘后保留，
 *   序列化的 elements / appState / files 胜出（元素数 +1）；
 * - 超限错误态：33MB 触发可读「超过上限」错误、无白屏、无编辑入口；
 *   5MB 白板可进入编辑、画矩形、保存成功且落盘 > 5MB 且为合法 JSON；
 * - 未保存关闭拦截：真实关闭路径（TabBar ×）被拦截 → 取消留在编辑态且改动不丢 →
 *   保存后再次关闭不再拦截。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const STANDARD_KEYS = [
  "type",
  "version",
  "source",
  "elements",
  "appState",
  "files",
];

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

async function lastSavedContent(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_excalidraw_save_calls__: { content: string }[];
        }
      ).__biaoyue_excalidraw_save_calls__.at(-1)?.content ?? "",
  );
}

async function diskText(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_disk__?: string | null })
        .__biaoyue_excalidraw_disk__ ?? null,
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
  await expect(canvas.first()).toBeVisible({ timeout: 60000 });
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

test("保存合并保真：source 与未知顶层字段保留、序列化字段胜出（A-3.1）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  const original = {
    type: "excalidraw",
    version: 2,
    source: "orig-md-source.excalidraw",
    customTop: { x: 1 },
    elements: [
      {
        id: "rect-1",
        type: "rectangle",
        x: 20,
        y: 20,
        width: 120,
        height: 60,
        angle: 0,
        strokeColor: "#1e1e1e",
        backgroundColor: "transparent",
        fillStyle: "solid",
        strokeWidth: 2,
        strokeStyle: "solid",
        roughness: 1,
        opacity: 100,
        seed: 1,
        roundness: null,
        isDeleted: false,
        boundElements: null,
        updated: 1,
        link: null,
        locked: false,
        groupIds: [],
        frameId: null,
        index: null,
        version: 1,
        versionNonce: 1,
      },
    ],
    appState: {
      viewBackgroundColor: "white",
      gridSize: null,
      gridStep: null,
      gridModeEnabled: false,
    },
    files: {},
  };

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_source__ = ${JSON.stringify(
      JSON.stringify(original),
    )};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  const canvas = await enterEdit(page);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(1);

  const saved = await lastSavedContent(page);
  const parsed = JSON.parse(saved) as Record<string, unknown>;
  expect(parsed.source).toBe("orig-md-source.excalidraw");
  const unknownKeys = Object.keys(parsed).filter(
    (k) => !STANDARD_KEYS.includes(k),
  );
  expect(unknownKeys).toEqual(["customTop"]);
  expect(parsed.customTop).toEqual({ x: 1 });
  const elements = parsed.elements as { id: string }[];
  expect(elements).toHaveLength(2);
  expect(elements[0].id).toBe("rect-1");
  expect(parsed.appState).toBeTruthy();
  expect(parsed.files).toBeTruthy();
  expect(parsed.type).toBe("excalidraw");

  // 落盘内容 == 保存内容（mock 写盘）；保存后留在编辑态，只读预览不重挂。
  const disk = await diskText(page);
  expect(JSON.parse(disk as string).source).toBe("orig-md-source.excalidraw");
  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");
  expect(consoleErrors).toEqual([]);
});

test("超限错误态可读、无白屏；5MB 白板可编辑保存（A-3.1）", async ({
  page,
}) => {
  test.setTimeout(900000);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_document_error__ =
      "Excalidraw 画布文本 34603008 字节超过上限 33554432";`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  const viewer = page.getByTestId("excalidraw-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(viewer).toContainText("超过上限");
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);
  await expect(page.locator(".excalidraw canvas")).toHaveCount(0);

  // 5MB 白板：大负载放在顶层自定义字段（避免只读预览 / 编辑器文本换行卡死），
  // 元素本身保持普通矩形。进入编辑 → 画矩形 → 保存成功，落盘仍 > 5MB。
  const big = "x".repeat(5 * 1024 * 1024 + 64 * 1024);
  await page.evaluate((pad) => {
    const w = window as unknown as Record<string, unknown>;
    const scene = {
      type: "excalidraw",
      version: 2,
      source: "big.excalidraw",
      bigPad: pad,
      elements: [
        {
          id: "rect-big",
          type: "rectangle",
          x: 20,
          y: 20,
          width: 120,
          height: 60,
          angle: 0,
          strokeColor: "#1e1e1e",
          backgroundColor: "transparent",
          fillStyle: "solid",
          strokeWidth: 2,
          strokeStyle: "solid",
          roughness: 1,
          opacity: 100,
          seed: 1,
          roundness: null,
          isDeleted: false,
          boundElements: null,
          updated: 1,
          link: null,
          locked: false,
          groupIds: [],
          frameId: null,
          index: null,
          version: 1,
          versionNonce: 1,
        },
      ],
      appState: { viewBackgroundColor: "white" },
      files: {},
    };
    const source = JSON.stringify(scene);
    w.__biaoyue_excalidraw_document_error__ = null;
    w.__biaoyue_excalidraw_source__ = source;
    w.__biaoyue_excalidraw_disk__ = source;
    w.__biaoyue_excalidraw_disk_sha__ = null;
  }, big);
  await openFile(page, "/Users/test/board-big.excalidraw");

  const canvas = await enterEdit(page);
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
  // 5MB 场景的 sha256 是同步长任务，会阻塞 rAF；保存前再等一帧确保画布提交。
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await page.getByTestId("excalidraw-save").click();
  // 5MB 的 mock sha256 是同步长任务，主线程被占时 page.evaluate 会排队；
  // 页面内轮询一次来回，等保存落定且编辑态退出后一次性取回结果。
  const result = await page.evaluate(
    () =>
      new Promise<{
        calls: number;
        diskLen: number;
        elements: number;
        source: string;
        hostCount: number;
      }>((resolve) => {
        const start = Date.now();
        const tick = () => {
          const w = window as unknown as {
            __biaoyue_excalidraw_save_calls__?: unknown[];
            __biaoyue_excalidraw_disk__?: string | null;
          };
          const calls = w.__biaoyue_excalidraw_save_calls__?.length ?? 0;
          const disk = w.__biaoyue_excalidraw_disk__ ?? null;
          const hostCount = document.querySelectorAll(
            '[data-testid="excalidraw-editor-host"]',
          ).length;
          if (
            (calls >= 1 && disk !== null && hostCount === 1) ||
            Date.now() - start > 120000
          ) {
            let elements = 0;
            let source = "";
            try {
              const parsed = JSON.parse(disk ?? "{}") as {
                elements?: unknown[];
                source?: string;
              };
              elements = parsed.elements?.length ?? 0;
              source = parsed.source ?? "";
            } catch {
              // 磁盘内容非法时按 0 / 空串上报，断言会失败并给出原因。
            }
            resolve({
              calls,
              diskLen: disk?.length ?? 0,
              elements,
              source,
              hostCount,
            });
          } else {
            setTimeout(tick, 300);
          }
        };
        tick();
      }),
  );
  expect(result.calls).toBe(1);
  expect(result.diskLen).toBeGreaterThan(5_000_000);
  expect(result.elements).toBe(2);
  expect(result.source).toBe("big.excalidraw");
  expect(result.hostCount).toBe(1);
});

test("未保存关闭拦截：取消保留编辑态、保存后关闭不再拦截（A-3.1）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/board.excalidraw");

  const canvas = await enterEdit(page);
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  // 真实关闭路径：hover 页签让 × 显示，点它。
  const tab = page.locator("[data-tab-id]", { hasText: "board.excalidraw" });
  const closeBtn = tab.first().locator('button[title="关闭 (Cmd+W)"]');
  await tab.first().hover();
  const before = await saveCalls(page);
  await closeBtn.click();

  const dialog = page.getByTestId("excalidraw-unsaved-close");
  await expect(dialog).toBeVisible({ timeout: 3000 });
  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  // 取消：浮层消失，编辑态与改动保留。
  await page.getByTestId("excalidraw-unsaved-close-cancel").click();
  await expect(dialog).toHaveCount(0);
  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible();
  expect(await saveCalls(page)).toBe(before);

  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(before + 1);
  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");

  // 再次关闭：不再拦截，页签关闭。
  await tab.first().hover();
  await closeBtn.click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-viewer")).toHaveCount(0);
  await expect(
    page.locator("[data-tab-id]", { hasText: "board.excalidraw" }),
  ).toHaveCount(0);
});

test("未保存关闭拦截：Esc 取消、仍然关闭丢弃改动并关闭页签（A-3.1）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  const path = "/Users/test/discard-board.excalidraw";
  await openFile(page, path);

  const canvas = await enterEdit(page);
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  const tab = page.locator("[data-tab-id]", {
    hasText: "discard-board.excalidraw",
  });
  const closeBtn = tab.first().locator('button[title="关闭 (Cmd+W)"]');
  await tab.first().hover();
  await closeBtn.click();
  const dialog = page.getByTestId("excalidraw-unsaved-close");
  await expect(dialog).toBeVisible({ timeout: 3000 });

  // Esc 等同取消：留在编辑态与改动仍在。
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  // 再次关闭并「仍然关闭」：页签关闭、无残留浮层、不写盘。
  await tab.first().hover();
  await closeBtn.click();
  await expect(dialog).toBeVisible({ timeout: 3000 });
  await page.getByTestId("excalidraw-unsaved-close-discard").click();
  await expect(dialog).toHaveCount(0);
  await expect(host(page)).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-viewer")).toHaveCount(0);
  await expect(
    page.locator("[data-tab-id]", { hasText: "discard-board.excalidraw" }),
  ).toHaveCount(0);
  expect(await saveCalls(page)).toBe(0);
});
