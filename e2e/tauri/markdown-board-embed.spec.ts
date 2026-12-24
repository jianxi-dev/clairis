import { test, expect, type Page } from "@playwright/test";

/**
 * Markdown 内嵌只读白板（excalidraw-editor 2.4 / D7）。
 *
 * 断言（功能语言）：
 * - `![白板](demo.excalidraw)` 的 md 打开：内嵌白板出现（内嵌 svg 有矩形），
 *   编辑引擎 chunk 请求数 = 0；
 * - 点「编辑白板」：编辑器画布出现（chunk 此时才加载）；退出编辑后内嵌块无残留；
 * - `![白板](demo.excalidraw.md)` 同样内嵌渲染；
 * - 引用不存在的文件：出可读回退提示，无空白白板块。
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

const DOC_PATH = "/Users/test/embed.md";
const BOARD_PATH = "/Users/test/demo.excalidraw";
const BOARD_MD_PATH = "/Users/test/demo.excalidraw.md";
const MISSING_PATH = "/Users/test/missing.excalidraw";

function installProbe(page: Page) {
  const state = { editorRequests: [] as string[] };
  page.on("request", (r) => {
    const pathname = new URL(r.url()).pathname;
    if (
      pathname.includes("@excalidraw") ||
      pathname.endsWith("/ExcalidrawEditor.tsx") ||
      pathname.endsWith("/ExcalidrawEditor.js")
    ) {
      state.editorRequests.push(pathname);
    }
  });
  return state;
}

async function openDoc(page: Page, doc: string) {
  await page.evaluate(
    ([docPath, d]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(docPath, d, "embed.md");
    },
    [DOC_PATH, doc] as const,
  );
  await page.evaluate(() => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setEditorMode: (m: string) => void } };
      }
    ).__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.waitForTimeout(300);
}

/** 注入白板磁盘：原生 .excalidraw 与 .excalidraw.md 各一份。 */
async function seedBoards(page: Page) {
  await page.evaluate(
    ([scene, boardPath, boardMdPath]) => {
      const w = window as unknown as Record<string, unknown>;
      const sceneJson = JSON.stringify(scene);
      const LZ = (
        window as unknown as { LZString: { compressToBase64(s: string): string } }
      ).LZString;
      const compact = LZ.compressToBase64(sceneJson);
      const parts: string[] = [];
      for (let i = 0; i < compact.length; i += 256)
        parts.push(compact.slice(i, i + 256));
      const md = [
        "---",
        "excalidraw-plugin: parsed",
        "tags: [excalidraw]",
        "---",
        "",
        "## Drawing",
        "```compressed-json",
        parts.join("\n\n"),
        "```",
        "%%",
      ].join("\n");
      w.__biaoyue_excalidraw_disk_map__ = {
        [boardPath]: sceneJson,
        [boardMdPath]: md,
      };
    },
    [SCENE, BOARD_PATH, BOARD_MD_PATH] as const,
  );
}

test("内嵌 .excalidraw：只读白板出现、编辑 chunk 不加载、编辑入口打开页签并进入编辑", async ({
  page,
}) => {
  const probe = installProbe(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoards(page);

  await openDoc(page, `![白板](${BOARD_PATH})\n`);

  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget).toHaveCount(1);
  await expect(
    widget.locator('svg[data-testid="embed-excalidraw-svg"] g[data-kind="rectangle"]'),
  ).toHaveCount(1);
  // 内嵌渲染不加载编辑引擎 chunk。
  expect(probe.editorRequests).toEqual([]);

  // 点「编辑白板」→ 打开白板页签并进入编辑态（chunk 此时才加载）。
  await widget.getByTestId("embed-excalidraw-edit").click();
  const host = page.getByTestId("excalidraw-editor-host");
  await expect(host.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  expect(probe.editorRequests.length).toBeGreaterThan(0);

  // 退出编辑 → 编辑节点无残留（画布消失、回只读预览）。
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.locator(".excalidraw canvas")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-svg")).toHaveCount(1);

  // 切回 md 页签：内嵌白板仍在（无残留编辑节点）。
  await page.getByRole("tab", { name: "embed.md" }).click();
  await expect(
    page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]'),
  ).toHaveCount(1);
  await expect(
    page.locator('.cm-embed-widget[data-embed-kind="excalidraw"] .excalidraw canvas'),
  ).toHaveCount(0);

  // 再点「编辑白板」（页签已存在）：仍进入编辑态，不重复加载 chunk 之外无残留。
  await page
    .locator('.cm-embed-widget[data-embed-kind="excalidraw"]')
    .getByTestId("embed-excalidraw-edit")
    .click();
  await expect(host.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.locator(".excalidraw canvas")).toHaveCount(0);
});

test("内嵌 .excalidraw.md：同样内嵌渲染", async ({ page }) => {
  const probe = installProbe(page);
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoards(page);

  await openDoc(page, `![白板](${BOARD_MD_PATH})\n`);

  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget).toHaveCount(1);
  await expect(
    widget.locator('svg[data-testid="embed-excalidraw-svg"] g[data-kind="rectangle"]'),
  ).toHaveCount(1);
  expect(probe.editorRequests).toEqual([]);
});

test("引用不存在的白板：可读回退、无空白白板块", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoards(page);
  // 该路径读盘失败（mock 的失败注入），模拟「文件不存在 / 损坏」。
  await page.evaluate((p) => {
    (window as unknown as Record<string, unknown>).__biaoyue_excalidraw_fail__ = [
      p,
    ];
  }, MISSING_PATH);

  await openDoc(page, `![白板](${MISSING_PATH})\n`);

  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget).toHaveCount(1);
  await expect(widget.locator(".cm-embed-fallback")).toHaveCount(1);
  await expect(widget.locator(".cm-embed-fallback")).not.toHaveText("");
  // 无空白白板块：没有 svg，也没有「编辑白板」入口。
  await expect(
    widget.locator('svg[data-testid="embed-excalidraw-svg"]'),
  ).toHaveCount(0);
  await expect(widget.getByTestId("embed-excalidraw-edit")).toHaveCount(0);
});
