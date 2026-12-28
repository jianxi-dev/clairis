import { test, expect, type Page } from "@playwright/test";
import {
  clickEditorMenuItem,
  expectMenuEditPresent,
} from "../helpers/excalidraw-menu-edit";

/**
 * Markdown 内嵌只读白板（excalidraw-editor-2 1.1：改官方只读渲染；1.7：修「无法读取白板」）。
 *
 * 断言（功能语言）：
 * - `![白板](demo.excalidraw)` 的 md 打开：内嵌官方只读画布出现；
 * - 点「编辑白板」：编辑器画布出现；退出编辑后内嵌块无残留；
 * - `![白板](demo.excalidraw.md)` 同样内嵌渲染；
 * - 相对引用（含空格 / 中文 / 子目录）在编辑态与预览态都解析到文档目录并显示；
 * - 裸 `.md` 的 Obsidian 白板引用：按内容嗅探显示白板；普通 `.md` 仍内嵌文档；
 * - `.excalidraw.svg` 图片容器引用：内嵌白板；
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

async function openDoc(
  page: Page,
  doc: string,
  mode: "edit" | "preview" = "edit",
  docPath: string = DOC_PATH,
) {
  await page.evaluate(
    ([p, d]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, d, "embed.md");
    },
    [docPath, doc] as const,
  );
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setEditorMode: (x: string) => void } };
      }
    ).__biaoyue_store__.getState().setEditorMode(m);
  }, mode);
  await page.waitForTimeout(400);
}

/** 生成一份 Obsidian 裸 `.md` 白板磁盘文本（compressed-json 折行）。 */
async function bareMdBoardText(page: Page, scene: unknown): Promise<string> {
  return page.evaluate((s) => {
    const sceneText = JSON.stringify(s);
    const LZ = (window as unknown as { LZString: { compressToBase64(x: string): string } })
      .LZString;
    const compact = LZ.compressToBase64(sceneText);
    const parts: string[] = [];
    for (let i = 0; i < compact.length; i += 256)
      parts.push(compact.slice(i, i + 256));
    return [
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
  }, scene);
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

test("内嵌 .excalidraw：官方只读白板出现、编辑入口打开页签并进入编辑", async ({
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
    widget.locator(".excalidraw canvas").first(),
  ).toBeVisible({ timeout: 15000 });
  // 点「编辑白板」→ 打开白板页签并进入编辑态（chunk 此时才加载）。
  await widget.getByTestId("embed-excalidraw-edit").click();
  const host = page.getByTestId("excalidraw-editor-host");
  await expect(host.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  expect(probe.editorRequests.length).toBeGreaterThan(0);

  // 退出编辑 → 编辑宿主无残留（回只读预览）。
  await clickEditorMenuItem(page, "退出编辑", page.getByTestId("excalidraw-editor-canvas"));
  await expect(page.locator(".excalidraw-editor-host .excalidraw canvas")).toHaveCount(0);
  await expectMenuEditPresent(page, page.getByTestId("excalidraw-readonly-stage"));

  // 切回 md 页签：内嵌白板仍在（无残留编辑节点）。
  await page.getByRole("tab", { name: "embed.md" }).click();
  await expect(
    page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]'),
  ).toHaveCount(1);
  await expect(
    page.locator('.cm-embed-widget[data-embed-kind="excalidraw"] .excalidraw-editor-host'),
  ).toHaveCount(0);

  // 再点「编辑白板」（页签已存在）：仍进入编辑态，不重复加载 chunk 之外无残留。
  await page
    .locator('.cm-embed-widget[data-embed-kind="excalidraw"]')
    .getByTestId("embed-excalidraw-edit")
    .click();
  await expect(host.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await clickEditorMenuItem(page, "退出编辑", page.getByTestId("excalidraw-editor-canvas"));
  await expect(page.locator(".excalidraw-editor-host .excalidraw canvas")).toHaveCount(0);
});

test("内嵌 .excalidraw.md：同样内嵌渲染", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoards(page);

  await openDoc(page, `![白板](${BOARD_MD_PATH})\n`);

  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget).toHaveCount(1);
  await expect(
    widget.locator(".excalidraw canvas").first(),
  ).toBeVisible({ timeout: 15000 });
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
  // 无空白白板块：没有只读画布，也没有「编辑白板」入口。
  await expect(widget.locator(".excalidraw canvas")).toHaveCount(0);
  await expect(widget.getByTestId("embed-excalidraw-edit")).toHaveCount(0);
});

test("相对引用（含空格 / 中文 / 子目录）：编辑态与预览态都解析到文档目录", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  const sceneJson = JSON.stringify(SCENE);
  await page.evaluate((json) => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_excalidraw_disk_map__ = {
      "/Users/test/我的 白板.excalidraw": json,
      "/Users/test/boards/demo.excalidraw": json,
    };
  }, sceneJson);

  // 编辑态：含空格的中文文件名（尖括号引用）。
  await openDoc(page, "![白板](<我的 白板.excalidraw>)\n", "edit");
  const editWidget = page.locator(
    '.cm-embed-widget[data-embed-kind="excalidraw"]',
  );
  await expect(editWidget).toHaveCount(1);
  await expect(
    editWidget.locator(".excalidraw canvas").first(),
  ).toBeVisible({ timeout: 15000 });

  // 预览态：子目录相对引用（画布已挂载；预览容器高度由 CSS 决定，故断言画布
  // 存在且非零宽，不用 toBeVisible 的高度条件）。
  await openDoc(page, "![白板](boards/demo.excalidraw)\n", "preview");
  const previewHost = page.locator(".preview-embed-excalidraw");
  await expect(previewHost).toHaveCount(1);
  await expect(previewHost.locator(".excalidraw canvas").first()).toBeAttached();
  await expect(previewHost.getByTestId("embed-excalidraw-edit")).toHaveCount(1);
});

test("裸 .md 白板引用：按内容嗅探显示白板；普通 .md 仍内嵌文档", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  const board = await bareMdBoardText(page, SCENE);
  await page.evaluate(
    ([text]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__biaoyue_excalidraw_disk_map__ = {
        "/Users/test/思考致富.md": text,
      };
      w.__biaoyue_disk_contents__ = {
        "/Users/test/note.md": "# 内嵌标题\n\n正文",
      };
    },
    [board] as const,
  );

  // 编辑态：裸 .md 白板 → 内嵌官方只读画布（画布已挂载；官方引擎按容器
  // 尺寸计算画布高度，headless 下可能为 0，故断言画布存在 + 编辑入口）。
  await openDoc(page, "![白板](思考致富.md)\n", "edit");
  const widget = page.locator('.cm-embed-widget[data-embed-kind="md"]');
  await expect(widget).toHaveCount(1);
  await expect(widget.locator(".excalidraw canvas").first()).toBeAttached();
  await expect(widget.getByTestId("embed-excalidraw-edit")).toHaveCount(1);

  // 预览态：裸 .md 白板 → 内嵌官方只读画布（画布已挂载；官方引擎按容器
  // 尺寸计算画布高度，headless 下可能为 0，故断言画布存在 + 编辑入口）。
  await openDoc(page, "![白板](思考致富.md)\n", "preview");
  const previewHost = page.locator(".preview-embed-excalidraw");
  await expect(previewHost).toHaveCount(1);
  await expect(previewHost.locator(".excalidraw canvas").first()).toBeAttached();
  await expect(previewHost.getByTestId("embed-excalidraw-edit")).toHaveCount(1);

  // 普通 .md：仍内嵌 Markdown 文档（标题可见），不出白板。
  await openDoc(page, "![笔记](note.md)\n", "edit");
  const mdWidget = page.locator('.cm-embed-widget[data-embed-kind="md"]');
  await expect(mdWidget).toHaveCount(1);
  await expect(mdWidget.locator("h1")).toHaveCount(1);
  await expect(mdWidget.locator(".excalidraw canvas")).toHaveCount(0);
});

test("内嵌 .excalidraw.svg：图片容器引用显示白板", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  const svg = await page.evaluate((s) => {
    const w = window as unknown as {
      __biaoyue_excalidraw_svg_sample__: (scene: string) => string;
    };
    return w.__biaoyue_excalidraw_svg_sample__(s);
  }, JSON.stringify(SCENE));
  await page.evaluate(
    ([text]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__biaoyue_excalidraw_disk_map__ = {
        "/Users/test/demo.excalidraw.svg": text,
      };
    },
    [svg] as const,
  );

  await openDoc(page, "![白板](demo.excalidraw.svg)\n", "edit");
  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget).toHaveCount(1);
  await expect(
    widget.locator(".excalidraw canvas").first(),
  ).toBeVisible({ timeout: 15000 });
});

test("引用未登记的路径：可读回退（不回落默认场景）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  // 注入别的路径：当前引用路径未登记 → 与真实 Rust 的「文件不存在」同口径。
  await page.evaluate(
    ([json]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__biaoyue_excalidraw_disk_map__ = {
        "/Users/test/别的.excalidraw": json,
      };
    },
    [JSON.stringify(SCENE)] as const,
  );

  await openDoc(page, "![白板](不存在.excalidraw)\n", "edit");
  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget).toHaveCount(1);
  const fallback = widget.locator(".cm-embed-fallback");
  await expect(fallback).toHaveCount(1);
  await expect(fallback).toContainText("无法读取");
  // 不回落默认场景：无画布、无编辑入口。
  await expect(widget.locator(".excalidraw canvas")).toHaveCount(0);
  await expect(widget.getByTestId("embed-excalidraw-edit")).toHaveCount(0);
});

test("行内代码里的白板语法：渲染为代码文本，不解析内嵌（#3255 / A-5.1）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoards(page);

  // 清单任务行：反引号包住 `![alt](x.excalidraw)`。
  await openDoc(page, "- [ ] `![alt](x.excalidraw)` 内嵌块\n", "edit");
  await expect(
    page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]'),
  ).toHaveCount(0);
  await expect(page.locator(".cm-embed-fallback")).toHaveCount(0);
  const code = page.locator(".cm-inline-code");
  await expect(code).toHaveCount(1);
  await expect(code.first()).toContainText("![alt](x.excalidraw)");

  // 预览态：同样保持代码文本，不出内嵌容器。
  await openDoc(page, "- [ ] `![alt](x.excalidraw)` 内嵌块\n", "preview");
  await expect(page.locator(".preview-embed-excalidraw")).toHaveCount(0);
  await expect(page.locator("code")).toContainText("![alt](x.excalidraw)");
});

test("独占段白板引用：无显式宽度默认全宽 + 编辑入口 + 相对路径（#3255 / A-5.2）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoards(page);

  // 相对路径引用（文档在 /Users/test/embed.md → 同目录 demo.excalidraw）。
  await openDoc(page, "![白板](demo.excalidraw)\n", "edit");
  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget).toHaveCount(1);
  await expect(widget.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect(widget.getByTestId("embed-excalidraw-edit")).toHaveCount(1);

  // 全宽：widget 与 frame 宽度 ≈ 正文纸宽（>50%，且不为窄条）。
  const widths = await page.evaluate(() => {
    const w = document.querySelector(
      '.cm-embed-widget[data-embed-kind="excalidraw"]',
    ) as HTMLElement | null;
    const frame = w?.querySelector(".cm-embed-frame") as HTMLElement | null;
    const content = document.querySelector(".cm-content") as HTMLElement | null;
    const wr = w?.getBoundingClientRect();
    const fr = frame?.getBoundingClientRect();
    const cr = content?.getBoundingClientRect();
    return {
      widget: wr?.width ?? 0,
      frame: fr?.width ?? 0,
      content: cr?.width ?? 0,
      contentPadding: content
        ? getComputedStyle(content).paddingLeft
        : "",
    };
  });
  expect(widths.widget).toBeGreaterThan(widths.content * 0.5);
  expect(widths.frame).toBeGreaterThan(widths.content * 0.5);
  // widget 与 frame 同宽（frame 跟随容器），且贴近纸宽（允许内边距差）。
  expect(Math.abs(widths.widget - widths.frame)).toBeLessThan(2);
  expect(widths.widget).toBeGreaterThan(widths.content * 0.85);
});
