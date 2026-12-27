import { test, expect, type Page } from "@playwright/test";

/**
 * 字体分类按钮（手绘 / 正常 / 代码）中文提示补齐
 * （excalidraw-editor-4 1.4 / A-4.1 D4）。
 *
 * 断言（基于真实渲染 DOM）：
 * - 编辑态选中文字后，字体分类按钮共 3 个（不新增 / 不删除）；
 * - 三个按钮的提示（title / aria-label / textContent）为中文「手绘 / 正常 / 代码」；
 * - 提示中不含英文残留 Hand-drawn / Normal / Code；
 * - 退出编辑后无残留提示。
 *
 * 根因：按钮文案由官方 `g("labels.handDrawn"|"labels.normal"|"labels.code")`
 * 驱动（index.js 的 `Uy` 数组），值取自 zh-CN locale。补丁
 * `scripts/excalidraw-patches.mjs` 把这三个键值纠正为「手绘 / 正常 / 代码」，
 * 并在 `assertZhLocale()` 里逐值断言（英文残留 = 0）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SCENE = `
  window.__biaoyue_excalidraw_scene__ = {
    elements: [
      { id: "text-1", kind: "text", x: 80, y: 80, width: 220, height: 40,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: "你好标月", fontSize: 28, points: [] }
    ],
    diagnostics: []
  };
`;

const EDIT_SOURCE = `
  window.__biaoyue_excalidraw_source__ = JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "biaoyue",
    elements: [
      { id: "text-1", type: "text", x: 80, y: 80, width: 220, height: 40,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1,
        opacity: 100, seed: 1, roundness: null, isDeleted: false,
        boundElements: null, updated: 1, link: null, locked: false,
        groupIds: [], frameId: null, index: null, version: 1, versionNonce: 1,
        fontSize: 28, fontFamily: 2, text: "你好标月",
        textAlign: "left", verticalAlign: "top", containerId: null,
        originalText: "你好标月", autoResize: true, lineHeight: 1.25 }
    ],
    appState: { viewBackgroundColor: "#ffffff" },
    files: {}
  });
`;

const CATEGORY_BUTTONS = [
  { testId: "font-family-hand-drawn", zh: "手绘", en: "Hand-drawn" },
  { testId: "font-family-normal", zh: "正常", en: "Normal" },
  { testId: "font-family-code", zh: "代码", en: "Code" },
] as const;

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

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas.first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(500);
}

async function selectTextElement(page: Page) {
  const selectTool = page.getByTestId("toolbar-selection");
  await expect(selectTool).toHaveCount(1);
  await selectTool.evaluate((el) => {
    const label = el.closest("label") ?? (el as HTMLElement);
    (label as HTMLElement).click();
  });
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.getByTestId("font-family-show-fonts")).toHaveCount(1);
}

/** 收集按钮的所有提示面：title / aria-label / textContent / value / placeholder。 */
function collectHints(page: Page, testId: string) {
  return page.evaluate((id) => {
    const el = document.querySelector(`[data-testid="${id}"]`);
    if (!el) return null;
    const attrs = ["title", "aria-label", "aria-labelledby", "value", "placeholder", "alt"];
    const hints: Record<string, string> = {};
    for (const a of attrs) {
      const v = el.getAttribute(a);
      if (v) hints[a] = v;
    }
    const text = (el.textContent ?? "").trim();
    if (text) hints.textContent = text;
    // 官方可能把提示放在子节点（如 sr-only span）。
    el.querySelectorAll("[title], [aria-label]").forEach((child) => {
      const t = child.getAttribute("title");
      const l = child.getAttribute("aria-label");
      if (t) hints[`child:title`] = t;
      if (l) hints[`child:aria-label`] = l;
    });
    return hints;
  }, testId);
}

test("字体分类按钮提示为中文（手绘/正常/代码），英文残留 0，按钮数量 3", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: SCENE });
  await page.addInitScript({ content: EDIT_SOURCE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/font-category.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  await enterEdit(page);
  await selectTextElement(page);
  await page.waitForTimeout(500);

  // 按钮数量 = 3（不新增 / 不删除）。
  for (const btn of CATEGORY_BUTTONS) {
    await expect(page.getByTestId(btn.testId)).toHaveCount(1);
  }
  const categoryCount = await page.evaluate(() => {
    const ids = [
      "font-family-hand-drawn",
      "font-family-normal",
      "font-family-code",
    ];
    return ids.reduce(
      (n, id) => n + document.querySelectorAll(`[data-testid="${id}"]`).length,
      0,
    );
  });
  expect(categoryCount).toBe(3);

  // 每个按钮的提示面为中文，且不含英文残留。
  for (const btn of CATEGORY_BUTTONS) {
    const hints = await collectHints(page, btn.testId);
    expect(hints).not.toBeNull();
    const flat = Object.values(hints ?? {}).join(" ");
    expect(flat).toContain(btn.zh);
    expect(flat).not.toContain(btn.en);
    // 精确英文残留（带引号值形态）= 0。
    expect(flat).not.toMatch(/Hand-drawn|Normal|Code/);
  }

  // 退出编辑：按钮随面板消失，无残留提示。
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  for (const btn of CATEGORY_BUTTONS) {
    await expect(page.getByTestId(btn.testId)).toHaveCount(0);
  }

  expect(consoleErrors).toEqual([]);
});
