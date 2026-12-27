import { test, expect, type Page } from "@playwright/test";

/**
 * 裸 `.md` 的 Obsidian Excalidraw 内容识别为白板（excalidraw-editor-2 1.3 / D4）。
 *
 * 断言（功能语言）：
 * - 扩展名 `.md` + frontmatter `excalidraw-plugin: parsed` + `## Drawing`：
 *   打开即白板预览（官方只读画布可见）+ 有「编辑」入口，不出 Markdown 乱码；
 * - 编辑保存后原编码与块外字节不变（往返可重开）；
 * - 普通 `.md`（无 `excalidraw-plugin:`）：仍按 Markdown 预览，白板入口 = 0；
 * - locked 裸 `.md` 白板：只读提示、无编辑入口；
 * - 缺块 / 损坏：可读错误态，无白屏。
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

async function openFileWithContent(page: Page, filePath: string, content: string) {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as {
        __biaoyue_openFile__?: (path: string, content: string, title: string) => void;
      };
      w.__biaoyue_openFile__?.(p, c, p.split("/").pop() ?? p);
    },
    [filePath, content],
  );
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

function host(page: Page) {
  return page.getByTestId("excalidraw-editor-host");
}

/** 生成一份裸 `.md` 白板磁盘样本（compressed-json 折行 + 块外正文字节）。 */
async function bareMdSample(page: Page, plugin: string): Promise<string> {
  return page.evaluate(
    ([scene, plug]) => {
      const sceneText = JSON.stringify(scene, null, 2);
      const LZ = (window as unknown as { LZString: { compressToBase64(s: string): string } })
        .LZString;
      const compact = LZ.compressToBase64(sceneText);
      const parts: string[] = [];
      for (let i = 0; i < compact.length; i += 256)
        parts.push(compact.slice(i, i + 256));
      return [
        "---",
        "",
        `excalidraw-plugin: ${plug}`,
        "tags: [excalidraw]",
        "",
        "---",
        "正文段落（块外，应逐字节保留）",
        "",
        "## Drawing",
        "```compressed-json",
        parts.join("\n\n"),
        "```",
        "%%",
        "",
        "结尾段落（块外，应保留）",
      ].join("\n");
    },
    [SCENE, plugin],
  );
}

async function seedDisk(page: Page, text: string) {
  await page.evaluate((t) => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_excalidraw_disk__ = t;
    w.__biaoyue_excalidraw_disk_sha__ = null;
    w.__biaoyue_excalidraw_save_calls__ = [];
  }, text);
}

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas.first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await expect(page.locator(".excalidraw canvas.interactive")).toHaveCount(1);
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
    await expect(tool.first()).toBeChecked();
  } else {
    await page.keyboard.press("2");
  }
  await page.waitForTimeout(200);
  const box = (await canvas.boundingBox())!;
  if (!box || box.width < 50 || box.height < 50) {
    throw new Error(`编辑画布尺寸异常：${JSON.stringify(box)}`);
  }
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.55);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, {
    steps: 8,
  });
  await page.evaluate(
    () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await page.mouse.up();
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
}

test("裸 .md 白板：识别 → 预览 → 编辑 → 保存往返，块外字节不变", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const md = await bareMdSample(page, "parsed");
  await seedDisk(page, md);
  // 内容经 __biaoyue_openFile__ 传入（真实打开流程会读盘，这里直接给内容）。
  await openFileWithContent(page, "/Users/test/思考致富.md", md);

  // 白板预览：官方只读画布可见，无 Markdown 渲染残留。
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  const viewer = page.getByTestId("excalidraw-viewer").last();
  await expect(viewer).not.toContainText("正文段落（块外，应逐字节保留）");
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(1);

  const canvas = await enterEdit(page);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(1);

  const disk = (await diskText(page)) as string;
  expect(disk).toContain("## Drawing");
  expect(disk).toContain("```compressed-json");
  expect(disk).toContain("excalidraw-plugin: parsed");
  // 块外字节逐字节不变。
  expect(disk.split("```compressed-json")[0]).toBe(
    md.split("```compressed-json")[0],
  );
  expect(disk.split("结尾段落（块外，应保留）")[1]).toBe(
    md.split("结尾段落（块外，应保留）")[1],
  );
  // 解码后元素 +1。
  const decoded = await page.evaluate((t) => {
    const body = t.split("```compressed-json")[1].split("```")[0];
    const LZ = (window as unknown as { LZString: { decompressFromBase64(s: string): string } })
      .LZString;
    return JSON.parse(LZ.decompressFromBase64(body.replace(/\s+/g, "")));
  }, disk);
  expect(decoded.elements.length).toBe(2);

  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");

  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(host(page)).toHaveCount(0);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
});

test("普通 .md：仍按 Markdown 预览，白板入口 = 0", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const plain = "# 标题\n\n## Drawing\n\n普通正文，不是白板。\n";
  await openFileWithContent(page, "/Users/test/普通笔记.md", plain);

  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);
  await expect(page.locator(".excalidraw canvas")).toHaveCount(0);
  await expect(page.locator(".preview-content").first()).toContainText("普通正文");
});

test("locked 裸 .md 白板：只读提示、无编辑入口", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const md = await bareMdSample(page, "locked");
  await seedDisk(page, md);
  await openFileWithContent(page, "/Users/test/locked.md", md);

  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-readonly-reason")).toContainText(
    "锁定",
  );
  expect(await saveCalls(page)).toBe(0);
});

test("缺块 / 损坏的裸 .md：可读错误态、无白屏", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // 嗅探命中（插件 frontmatter + `## Drawing`）但缺围栏块 → 查看器可读错误。
  const missing =
    "---\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n\n只有标题，没有围栏块\n";
  await seedDisk(page, missing);
  await openFileWithContent(page, "/Users/test/missing.md", missing);
  await expect(page.getByTestId("excalidraw-viewer").last()).toContainText(
    "Drawing",
  );
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);

  const corrupt =
    "---\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n```compressed-json\n!!!不是-base64!!!\n```\n";
  await seedDisk(page, corrupt);
  await openFileWithContent(page, "/Users/test/corrupt.md", corrupt);
  await expect(page.getByTestId("excalidraw-viewer").last()).toContainText(
    "解码失败",
  );
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);
});
