import { test, expect, type Page } from "@playwright/test";

/**
 * Obsidian Excalidraw Markdown（`.excalidraw.md`）只读预览 + 编辑 + 原位回写
 * （excalidraw-editor 2.1 / D4）。
 *
 * 断言（功能语言）：
 * - compressed-json 样本打开 → 白板出现且节点 ≥1 → 编辑画矩形 → ⌘S 保存 →
 *   重开解析出新增元素；
 * - json 样本同上往返；
 * - 保存后 frontmatter 与 Drawing 块外字节严格等于保存前；
 * - locked 文件：无编辑入口 + 可读提示；
 * - 缺块 / 损坏：可读错误态、无白屏。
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

function host(page: Page) {
  return page.getByTestId("excalidraw-editor-host");
}

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  // 交互层是 interactive canvas（static 是渲染层，不接事件）。
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas.first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  // 只读视图与编辑宿主各自挂载官方 canvas；断言交互画布唯一，避免 keep-alive
  // 累积的只读视图 canvas 被 .first() 误选（拖拽会画进只读视图）。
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
    // 等工具选中（radio checked）再画，避免点击与拖拽竞态。
    await expect(tool.first()).toBeChecked();
  } else {
    await page.keyboard.press("2");
  }
  await page.waitForTimeout(200);
  const box = (await canvas.boundingBox())!;
  if (!box || box.width < 50 || box.height < 50) {
    throw new Error(`编辑画布尺寸异常：${JSON.stringify(box)}`);
  }
  const interactiveCount = await page
    .locator(".excalidraw-editor-canvas .excalidraw canvas.interactive")
    .count();
  if (interactiveCount !== 1) {
    throw new Error(`编辑宿主内交互画布数量异常：${interactiveCount}`);
  }
  const toolState = await page.evaluate(() => {
    const host = document.querySelector(
      '[data-testid="excalidraw-editor-host"]',
    ) as HTMLElement | null;
    const canvas = document.querySelector(
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    ) as HTMLElement | null;
    return {
      hostRect: host?.getBoundingClientRect().toJSON() ?? null,
      canvasRect: canvas?.getBoundingClientRect().toJSON() ?? null,
      win: { w: window.innerWidth, h: window.innerHeight },
    };
  });
  if (!toolState.canvasRect || toolState.canvasRect.width < 50) {
    throw new Error(`画布几何异常：${JSON.stringify(toolState)}`);
  }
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
  // 诊断：读官方 scene 元素数（经 excalidrawAPI 不可达，用静态画布像素间接
  // 判断新增矩形是否落上：在预期落点区域采样非背景像素）。
}

/** 注入一份 `.excalidraw.md` 磁盘样本（mock 的 read 路径据此渲染）。 */
async function seedDisk(page: Page, text: string) {
  await page.evaluate((t) => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_excalidraw_disk__ = t;
    w.__biaoyue_excalidraw_disk_sha__ = null;
    w.__biaoyue_excalidraw_save_calls__ = [];
  }, text);
}

test("compressed-json：预览 → 编辑 → ⌘S 保存 → 重开解析出新增元素", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // 在页面上下文里生成样本（用注入的 LZString）。
  const md = await page.evaluate((scene) => {
    const sceneText = JSON.stringify(scene, null, 2);
    const LZ = (window as unknown as { LZString: { compressToBase64(s: string): string } })
      .LZString;
    const compact = LZ.compressToBase64(sceneText);
    const parts: string[] = [];
    for (let i = 0; i < compact.length; i += 256) parts.push(compact.slice(i, i + 256));
    return [
      "---",
      "",
      "excalidraw-plugin: parsed",
      "tags: [excalidraw]",
      "",
      "---",
      "正文段落（应逐字节保留）",
      "",
      "## Drawing",
      "```compressed-json",
      parts.join("\n\n"),
      "```",
      "%%",
    ].join("\n");
  }, SCENE);
  await seedDisk(page, md);
  await openFile(page, "/Users/test/board.excalidraw.md");

  // 只读预览：官方只读画布可见。
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  const canvas = await enterEdit(page);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");
  await drawRectangle(page, canvas);
  await expect(host(page)).toHaveAttribute("data-dirty", "true");

  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(1);

  // 落盘仍是合法 `.excalidraw.md`，且解码后元素 +1。
  const disk = await diskText(page);
  expect(disk).toContain("## Drawing");
  expect(disk).toContain("```compressed-json");
  const decoded = await page.evaluate((t) => {
    const body = t.split("```compressed-json")[1].split("```")[0];
    const LZ = (window as unknown as { LZString: { decompressFromBase64(s: string): string } })
      .LZString;
    return JSON.parse(LZ.decompressFromBase64(body.replace(/\s+/g, "")));
  }, disk as string);
  expect(decoded.elements.length).toBe(2);

  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");

  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(host(page)).toHaveCount(0);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
});

test("json：预览 → 编辑 → 保存往返，明文块保持不变", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const md = await page.evaluate((scene) => {
    return [
      "---",
      "",
      "excalidraw-plugin: parsed",
      "---",
      "正文",
      "",
      "## Drawing",
      "```json",
      JSON.stringify(scene, null, 2),
      "```",
      "%%",
    ].join("\n");
  }, SCENE);
  await seedDisk(page, md);
  await openFile(page, "/Users/test/board-json.excalidraw.md");

  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  const canvas = await enterEdit(page);
  await drawRectangle(page, canvas);
  // 等真实交互落定（dirty）再保存，避免画矩形与保存竞态。
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
  await page.waitForTimeout(600);
  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(1);
  await expect(host(page)).toHaveCount(1);
  await expect(host(page)).toHaveAttribute("data-dirty", "false");

  const disk = await diskText(page);
  expect(disk).toContain("```json");
  const savedCount = await page.evaluate(() => {
    const calls = (window as unknown as {
      __biaoyue_excalidraw_save_calls__: { content: string }[];
    }).__biaoyue_excalidraw_save_calls__;
    try {
      return (JSON.parse(calls.at(-1)?.content ?? "{}").elements as unknown[])
        .length;
    } catch {
      return -1;
    }
  });
  // 保存内容本身应含新增矩形（若为 1，说明画布未提交就保存）。
  expect(savedCount).toBe(2);
  // 轮询到落盘元素 +1（保存写盘与读取之间存在异步窗口）。
  await expect
    .poll(
      async () => {
        const d = await diskText(page);
        if (!d) return 0;
        const body = d.split("```json")[1]?.split("```")[0];
        if (!body) return 0;
        try {
          return (JSON.parse(body).elements as unknown[]).length;
        } catch {
          return 0;
        }
      },
      { timeout: 5000 },
    )
    .toBe(2);
});

test("保存后 frontmatter 与 Drawing 块外字节严格不变", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const md = await page.evaluate((scene) => {
    const sceneText = JSON.stringify(scene, null, 2);
    const LZ = (window as unknown as { LZString: { compressToBase64(s: string): string } })
      .LZString;
    const compact = LZ.compressToBase64(sceneText);
    const parts: string[] = [];
    for (let i = 0; i < compact.length; i += 256) parts.push(compact.slice(i, i + 256));
    return [
      "---",
      "",
      "excalidraw-plugin: parsed",
      "tags: [excalidraw]",
      "",
      "---",
      "前言正文段落",
      "",
      "%% 注释（块外，应保留）",
      "",
      "## Drawing",
      "```compressed-json",
      parts.join("\n\n"),
      "```",
      "%%",
      "",
      "结尾段落（块外，应保留）",
    ].join("\n");
  }, SCENE);
  await seedDisk(page, md);
  await openFile(page, "/Users/test/board-bytes.excalidraw.md");

  const canvas = await enterEdit(page);
  await drawRectangle(page, canvas);
  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 3000 }).toBe(1);

  const disk = (await diskText(page)) as string;
  // 块外前缀（到 ```compressed-json 之前）逐字节相同。
  const before = md.split("```compressed-json")[0];
  const after = disk.split("```compressed-json")[0];
  expect(after).toBe(before);
  // 块外后缀（结束围栏之后）逐字节相同。
  const beforeTail = md.split("```\n%%\n\n结尾段落（块外，应保留）")[1] ?? "";
  const afterTail = disk.split("```\n%%\n\n结尾段落（块外，应保留）")[1] ?? "";
  expect(afterTail).toBe(beforeTail);
  // frontmatter 关键字仍在。
  expect(disk).toContain("excalidraw-plugin: parsed");
  expect(disk).toContain("结尾段落（块外，应保留）");
});

test("locked：无编辑入口 + 可读提示", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const md = await page.evaluate((scene) => {
    const sceneText = JSON.stringify(scene, null, 2);
    const LZ = (window as unknown as { LZString: { compressToBase64(s: string): string } })
      .LZString;
    const compact = LZ.compressToBase64(sceneText);
    const parts: string[] = [];
    for (let i = 0; i < compact.length; i += 256) parts.push(compact.slice(i, i + 256));
    return [
      "---",
      "",
      "excalidraw-plugin: locked",
      "---",
      "",
      "## Drawing",
      "```compressed-json",
      parts.join("\n\n"),
      "```",
    ].join("\n");
  }, SCENE);
  await seedDisk(page, md);
  await openFile(page, "/Users/test/locked.excalidraw.md");

  // 只读预览可见，但无编辑入口，给可读锁定提示。
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-readonly-reason")).toContainText(
    "锁定",
  );
  expect(await saveCalls(page)).toBe(0);
});

test("缺块 / 损坏：可读错误态、无白屏", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // 缺 ## Drawing 段。
  await seedDisk(page, "---\nexcalidraw-plugin: parsed\n---\n只有正文，没有 Drawing 段\n");
  await openFile(page, "/Users/test/missing.excalidraw.md");
  await expect(page.getByTestId("excalidraw-viewer").last()).toContainText(
    "Drawing",
  );
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);

  // 损坏的 compressed-json 块（同一 test 内换文件，查看器 keep-alive 会累积，
  // 故断言最新一个查看器）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__biaoyue_excalidraw_disk__ =
      "---\nexcalidraw-plugin: parsed\n---\n\n## Drawing\n```compressed-json\n!!!不是-base64!!!\n```\n";
    w.__biaoyue_excalidraw_disk_sha__ = null;
  });
  await openFile(page, "/Users/test/corrupt.excalidraw.md");
  await expect(page.getByTestId("excalidraw-viewer").last()).toContainText(
    "解码失败",
  );
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(0);
});
