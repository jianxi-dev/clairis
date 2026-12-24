import { test, expect, type Page } from "@playwright/test";

/**
 * 编辑态工具栏「导出 SVG / 导出 PNG」（excalidraw-editor 2.3 / D4）。
 *
 * 断言（功能语言）：
 * - `.excalidraw` 打开 → 编辑态 → 点「导出 SVG」→ 保存对话框确认 → 导出文件是合法
 *   SVG 且内嵌 scene，原 `.excalidraw` 文件字节不变；
 * - 「导出 PNG」→ 新文件是合法 PNG（签名 + tEXt scene），解出元素数 ≥1，原文件不变；
 * - 取消对话框：无新文件、编辑态保留、无残留提示；
 * - 导出文件重新打开：白板出现、可进入编辑（复用 2.1/2.2 识别链路闭环）。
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

async function exportCalls(page: Page): Promise<unknown[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_export_calls__?: unknown[] })
        .__biaoyue_export_calls__ ?? [],
  );
}

function host(page: Page) {
  return page.getByTestId("excalidraw-editor-host");
}

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  // 非活动页签常驻挂载（display:none），全局选择器会命中旧页签的隐藏画布；
  // 只认活动编辑宿主内的可见画布。
  const canvas = host(page).locator(".excalidraw canvas");
  await expect(canvas.first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  return canvas.first();
}

/** 在页面上下文构造官方格式的 SVG / PNG 样本（mock 的编解码与 Rust 同口径）。 */
async function seedImage(page: Page, path: string, scene: unknown) {
  await page.evaluate(
    ([p, sc]) => {
      const w = window as unknown as {
        __biaoyue_excalidraw_disk__: string;
        __biaoyue_excalidraw_disk_sha__: string | null;
        __biaoyue_excalidraw_save_calls__: unknown[];
        __biaoyue_export_calls__: unknown[];
        __biaoyue_excalidraw_svg_sample__: (scene: string) => string;
        __biaoyue_excalidraw_png_sample__: (scene: string) => string;
      };
      const sceneJson = JSON.stringify(sc);
      w.__biaoyue_excalidraw_disk__ = /\.excalidraw\.png$/i.test(p as string)
        ? w.__biaoyue_excalidraw_png_sample__(sceneJson)
        : /\.excalidraw\.svg$/i.test(p as string)
          ? w.__biaoyue_excalidraw_svg_sample__(sceneJson)
          : sceneJson;
      w.__biaoyue_excalidraw_disk_sha__ = null;
      w.__biaoyue_excalidraw_save_calls__ = [];
      w.__biaoyue_export_calls__ = [];
    },
    [path, scene] as const,
  );
}

/** 读回导出产物里内嵌 scene 的元素数（验证导出文件可被识别链路再打开）。 */
async function exportedSceneElementCount(
  page: Page,
  path: string,
): Promise<number> {
  return page.evaluate(
    async ([p]) => {
      const w = window as unknown as {
        __biaoyue_export_calls__?: { base64: string }[];
        __biaoyue_excalidraw_image_scene__?: (
          path: string,
          disk: string,
        ) => Promise<string | null>;
      };
      const call = w.__biaoyue_export_calls__?.at(-1);
      if (!call) return -1;
      const isPng = /\.excalidraw\.png$/i.test(p as string);
      // SVG 分支要 UTF-8 文本，PNG 分支要 base64（与 mock 磁盘形态一致）。
      const disk = isPng
        ? call.base64
        : decodeURIComponent(escape(atob(call.base64)));
      const scene =
        (await w.__biaoyue_excalidraw_image_scene__?.(p as string, disk)) ??
        null;
      if (!scene) return -1;
      return (JSON.parse(scene).elements as unknown[]).length;
    },
    [path] as const,
  );
}

test("导出 SVG：落盘合法 SVG + 内嵌 scene，原文件字节不变", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/board.excalidraw", SCENE);
  await openFile(page, "/Users/test/board.excalidraw");
  await enterEdit(page);

  const shaBefore = await diskSha(page);
  expect(shaBefore).not.toBeNull();

  await page.getByTestId("excalidraw-export-svg").click();
  await expect
    .poll(() => exportCalls(page), { timeout: 10000 })
    .toHaveLength(1);

  const calls = await exportCalls(page);
  const call = calls[0] as { base64: string; defaultName: string };
  expect(call.defaultName).toBe("board.excalidraw.svg");
  const svg = await page.evaluate((b64) => atob(b64), call.base64);
  expect(svg).toContain("<svg");
  expect(svg).toContain("payload-type:application/vnd.excalidraw+json");
  expect(await exportedSceneElementCount(page, "/Users/test/board.excalidraw.svg")).toBeGreaterThanOrEqual(1);

  // 原文件字节不变，且保存链路未被触发。
  expect(await diskSha(page)).toBe(shaBefore);
  expect(await saveCalls(page)).toBe(0);
  await expect(host(page)).toHaveCount(1);
  await expect(page.getByTestId("excalidraw-editor-alert")).toContainText(
    "已导出",
  );
});

test("导出 PNG：合法 PNG（签名 + tEXt scene），原文件字节不变", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/board.excalidraw", SCENE);
  await openFile(page, "/Users/test/board.excalidraw");
  await enterEdit(page);

  const shaBefore = await diskSha(page);
  await page.getByTestId("excalidraw-export-png").click();
  await expect
    .poll(() => exportCalls(page), { timeout: 15000 })
    .toHaveLength(1);

  const calls = await exportCalls(page);
  const call = calls[0] as { base64: string; defaultName: string };
  expect(call.defaultName).toBe("board.excalidraw.png");
  const signatureOk = await page.evaluate((b64) => {
    const binary = atob(b64);
    const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (binary.length < 8) return false;
    return head.every((b, i) => binary.charCodeAt(i) === b);
  }, call.base64);
  expect(signatureOk).toBe(true);
  expect(
    await exportedSceneElementCount(page, "/Users/test/board.excalidraw.png"),
  ).toBeGreaterThanOrEqual(1);

  expect(await diskSha(page)).toBe(shaBefore);
  expect(await saveCalls(page)).toBe(0);
});

test("取消保存对话框：无新文件、编辑态保留、无残留提示", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/board.excalidraw", SCENE);
  await openFile(page, "/Users/test/board.excalidraw");
  await enterEdit(page);

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_save_dialog__ = { mode: "cancel" };
  });

  const shaBefore = await diskSha(page);
  await page.getByTestId("excalidraw-export-svg").click();
  await expect
    .poll(() => exportCalls(page), { timeout: 10000 })
    .toHaveLength(1);
  await page.waitForTimeout(300);

  // 取消：导出调用已发出，但没有落盘产物、无成功提示、编辑态与脏态不变。
  const saved = await page.evaluate(
    () =>
      (window as unknown as {
        __biaoyue_saved_binaries__?: { cancelled?: boolean }[];
      }).__biaoyue_saved_binaries__ ?? [],
  );
  expect(saved.filter((s) => !s.cancelled)).toHaveLength(0);
  expect(await diskSha(page)).toBe(shaBefore);
  expect(await saveCalls(page)).toBe(0);
  await expect(host(page)).toHaveCount(1);
  await expect(page.getByTestId("excalidraw-editor-alert")).toHaveCount(0);
});

test("导出文件重新打开：白板出现且可进入编辑", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/board.excalidraw", SCENE);
  await openFile(page, "/Users/test/board.excalidraw");
  await enterEdit(page);

  await page.getByTestId("excalidraw-export-svg").click();
  await expect
    .poll(() => exportCalls(page), { timeout: 10000 })
    .toHaveLength(1);

  // 把导出产物写回 mock 磁盘（SVG 是 UTF-8 文本），模拟落盘后重新打开。
  await page.evaluate(() => {
    const w = window as unknown as {
      __biaoyue_export_calls__?: { base64: string }[];
      __biaoyue_excalidraw_disk__: string;
    };
    const b64 = w.__biaoyue_export_calls__?.at(-1)?.base64 ?? "";
    w.__biaoyue_excalidraw_disk__ = decodeURIComponent(
      escape(atob(b64)),
    );
  });
  // 关掉来源页签，避免旧编辑宿主的隐藏画布干扰新页签的编辑态（keep-alive
  // 常驻挂载，非活动页签 display:none 但 DOM 与 canvas 仍在）。
  await page.evaluate(() => {
    const st = (window as unknown as {
      __biaoyue_store__: {
        getState(): {
          tabs: Record<string, { id: string; path: string }>;
          closeTab: (id: string) => void;
        };
      };
    }).__biaoyue_store__.getState();
    const src = Object.values(st.tabs).find(
      (t) => t.path === "/Users/test/board.excalidraw",
    );
    if (src) st.closeTab(src.id);
  });
  await openFile(page, "/Users/test/board.excalidraw.svg");

  await expect(page.getByTestId("excalidraw-svg")).toHaveCount(1);
  await expect(
    page.locator('svg[data-testid="excalidraw-svg"] g[data-kind="rectangle"]'),
  ).toHaveCount(1);
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(1);
  // 新页签从 display:none 切回时官方引擎挂载瞬间可能量到 0 尺寸；等容器稳定
  // 后再进编辑态（否则 canvas 保持 0x0）。
  await expect
    .poll(
      async () =>
        (await page.getByTestId("excalidraw-viewer-content").boundingBox())?.width ??
        0,
      { timeout: 5000 },
    )
    .toBeGreaterThan(0);
  await enterEdit(page);
  await expect(host(page)).toHaveCount(1);
});
