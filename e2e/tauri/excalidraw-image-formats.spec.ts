import { test, expect, type Page } from "@playwright/test";

/**
 * `.excalidraw.svg` / `.excalidraw.png` 内嵌 scene 只读 + 编辑 + 保存往返
 * （excalidraw-editor 2.2 / D4）。
 *
 * 断言（功能语言）：
 * - SVG 样本打开 → 白板出现且节点 ≥1 → 编辑画矩形 → ⌘S 保存 → 重开解析出新增元素，
 *   文件仍是合法 SVG 且内嵌 scene 与画布一致；
 * - PNG 样本同上往返，文件仍是合法 PNG（签名 + tEXt）；
 * - 无内嵌 scene 的 SVG：图片可见 + 可读提示 + 无编辑入口；
 * - 取消编辑：磁盘字节不变。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SCENE = {
  type: "excalidraw",
  version: 2,
  source: "biaoyue",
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
  appState: { viewBackgroundColor: "white", gridSize: null },
  files: {},
};

async function openFile(page: Page, filePath: string) {
  await page.evaluate((p) => {
    const w = window as unknown as {
      __biaoyue_openFile__?: (path: string, content: string, title: string) => void;
    };
    w.__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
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
  // keep-alive 累积的旧编辑宿主会让保存桥指向旧实例的 scene；断言唯一。
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
  const readonlyHosts = await page
    .getByTestId("excalidraw-readonly-host")
    .count();
  if (readonlyHosts !== 0) {
    throw new Error(`编辑态残留只读宿主：${readonlyHosts}`);
  }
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
  // 官方 pointermove 走 rAF 节流：松手前等一帧让最后一次位移提交，否则新元素
  // 宽高仍是 0，松手时被官方静默丢弃（captureUpdate: NEVER，连 dirty 都不报）。
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await page.mouse.up();
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
}

/** 在页面上下文构造官方格式的 SVG / PNG 样本（mock 的编解码与 Rust 同口径）。 */
async function seedImage(
  page: Page,
  path: string,
  scene: unknown,
  options?: { withoutScene?: boolean },
) {
  await page.evaluate(
    ([p, sc, opts]) => {
      const w = window as unknown as {
        __biaoyue_excalidraw_disk__: string;
        __biaoyue_excalidraw_disk_sha__: string | null;
        __biaoyue_excalidraw_save_calls__: unknown[];
        __biaoyue_excalidraw_svg_sample__: (scene: string) => string;
        __biaoyue_excalidraw_png_sample__: (scene: string) => string;
      };
      const sceneJson = JSON.stringify(sc);
      const isPng = /\.png$/i.test(p as string);
      if (opts?.withoutScene) {
        w.__biaoyue_excalidraw_disk__ = isPng
          ? // 无 scene 的最小 PNG（仅签名 + IHDR + IDAT + IEND）。
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
          : '<svg xmlns="http://www.w3.org/2000/svg"><metadata></metadata></svg>';
      } else {
        w.__biaoyue_excalidraw_disk__ = isPng
          ? w.__biaoyue_excalidraw_png_sample__(sceneJson)
          : w.__biaoyue_excalidraw_svg_sample__(sceneJson);
      }
      w.__biaoyue_excalidraw_disk_sha__ = null;
      w.__biaoyue_excalidraw_save_calls__ = [];
    },
    [path, scene, options ?? {}] as const,
  );
}

/** 在页面上下文读回磁盘内嵌 scene 的元素数（验证往返一致）。 */
async function embeddedSceneElementCount(
  page: Page,
  path: string,
): Promise<number> {
  return page.evaluate(
    async ([p]) => {
      const w = window as unknown as {
        __biaoyue_excalidraw_disk__?: string;
        __biaoyue_excalidraw_image_scene__?: (
          path: string,
          disk: string,
        ) => Promise<string | null>;
      };
      const disk = w.__biaoyue_excalidraw_disk__ ?? "";
      const scene = (await w.__biaoyue_excalidraw_image_scene__?.(p as string, disk)) ?? null;
      if (!scene) return -1;
      return (JSON.parse(scene).elements as unknown[]).length;
    },
    [path] as const,
  );
}

test("SVG：预览 → 编辑 → ⌘S 保存 → 重开解析出新增元素且仍是合法 SVG", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/board.excalidraw.svg", SCENE);
  await openFile(page, "/Users/test/board.excalidraw.svg");

  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  const canvas = await enterEdit(page);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 5000 }).toBe(1);

  // 落盘仍是合法 SVG，且内嵌 scene 元素 +1。
  const disk = await diskText(page);
  expect(disk).toContain("<svg");
  expect(disk).toContain("payload-start");
  expect(await embeddedSceneElementCount(page, "/Users/test/board.excalidraw.svg")).toBe(2);

  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");

  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(host(page)).toHaveCount(0);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
});

test("PNG：预览 → 编辑 → 保存 → 重开解析出新增元素且仍是合法 PNG", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/board.excalidraw.png", SCENE);
  await openFile(page, "/Users/test/board.excalidraw.png");

  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  const canvas = await enterEdit(page);
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  // 保存前再等一帧：确保画布提交（导出走异步 toBlob，元素读自 scene）。
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 5000 }).toBe(1);
  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");

  const disk = await diskText(page);
  expect(disk).toBeTruthy();
  // 仍是 PNG：base64 解码后首 8 字节为 PNG 签名。
  const signatureOk = await page.evaluate((d) => {
    const binary = atob(d as string);
    const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (binary.length < 8) return false;
    return head.every((b, i) => binary.charCodeAt(i) === b);
  }, disk);
  expect(signatureOk).toBe(true);
  const savedSceneCount = await embeddedSceneElementCount(
    page,
    "/Users/test/board.excalidraw.png",
  );
  expect(savedSceneCount).toBe(2);

  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(host(page)).toHaveCount(0);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
});

test("无内嵌 scene 的 SVG：图片可见 + 可读提示 + 无编辑入口", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/plain.excalidraw.svg", SCENE, {
    withoutScene: true,
  });
  await openFile(page, "/Users/test/plain.excalidraw.svg");

  await expect(page.getByTestId("excalidraw-plain-image")).toHaveCount(1);
  await expect(page.getByTestId("excalidraw-plain-image-hint")).toContainText(
    "没有内嵌",
  );
  await expect(page.getByTestId("excalidraw-plain-image-el")).toHaveCount(1);
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);
  expect(await saveCalls(page)).toBe(0);
});

test("取消编辑：磁盘字节不变", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/cancel.excalidraw.svg", SCENE);
  await openFile(page, "/Users/test/cancel.excalidraw.svg");

  const canvas = await enterEdit(page);
  const shaBefore = await diskSha(page);
  expect(shaBefore).not.toBeNull();
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  await page.getByTestId("excalidraw-cancel-edit").click();
  await expect(host(page)).toHaveCount(0);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  expect(await saveCalls(page)).toBe(0);
  expect(await diskSha(page)).toBe(shaBefore);
});
