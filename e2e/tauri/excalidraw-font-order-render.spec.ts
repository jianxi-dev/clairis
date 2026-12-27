import { test, expect, type Page } from "@playwright/test";

/**
 * 字体选择器中文名优先排序 + 本地中文字体真实渲染 / 保存回显
 * （excalidraw-editor-4 1.2 / A-2.1 A-2.2）。
 *
 * 断言（功能语言）：
 * - 字体选择器里中文名 / 本地化名字体（小赖、苹方-简、宋体-简）全部排在英文字族
 *   （Excalifont / Nunito / Cascadia / Comic Shanns / Lilita One）之前；
 * - 选中「苹方-简」后画布文字实际按该中文字族渲染（canvas 的 font 串含该族名，
 *   不是回退字体）；
 * - 保存后重开，仍选中同一字族且渲染不变；
 * - 全程零远程字体请求。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

/** 本机已安装字体（含中文族 + 一个拉丁族），顺序故意打乱以验证稳定排序。
 *  按族名字典序排序后：Arial=2000、Helvetica=2001、PingFang SC=2002、
 *  Songti SC=2003、Xiaolai=2004（见 excalidrawInitialData.sortLocalFonts）。 */
const SYSTEM_FONTS = `
  window.__biaoyue_system_fonts__ = [
    { family: "Arial", localized: "Arial" },
    { family: "PingFang SC", localized: "苹方-简" },
    { family: "Xiaolai", localized: "小赖字体" },
    { family: "Songti SC", localized: "宋体-简" },
    { family: "Helvetica", localized: "Helvetica" }
  ];
`;

/** 苹方-简的稳定 id（族名字典序第 3 个，2000 起）。 */
const PINGFANG_ID = 2002;

/** 默认 Excalifont 场景（fontFamily 5）：QG-5 探针发现官方把在用拉丁字族钉在
 *  scene 组最前，破坏「中文全在英文前」。此场景专测该回归。 */
const SCENE_EXCALIFONT = `
  window.__biaoyue_excalidraw_scene__ = {
    elements: [
      { id: "text-1", kind: "text", x: 80, y: 80, width: 200, height: 30,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: "你好，标月", fontSize: 24, fontFamily: "5", points: [] }
    ],
    diagnostics: []
  };
`;

/** 编辑态源码：文本用默认 Excalifont（fontFamily 5）。 */
const EDIT_SOURCE_EXCALIFONT = `
  window.__biaoyue_excalidraw_source__ = JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "biaoyue",
    elements: [
      { id: "text-1", type: "text", x: 80, y: 80, width: 200, height: 30,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1,
        opacity: 100, seed: 1, roundness: null, isDeleted: false,
        boundElements: null, updated: 1, link: null, locked: false,
        groupIds: [], frameId: null, index: null, version: 1, versionNonce: 1,
        fontSize: 24, fontFamily: 5, text: "你好，标月",
        textAlign: "left", verticalAlign: "top", containerId: null,
        originalText: "你好，标月", autoResize: true, lineHeight: 1.25 }
    ],
    appState: { viewBackgroundColor: "#ffffff" },
    files: {}
  });
`;

/** 只读预览场景：一个中文字文本，fontFamily 为本地中文字体族名（编辑态源码同族）。 */
const SCENE = `
  window.__biaoyue_excalidraw_scene__ = {
    elements: [
      { id: "text-1", kind: "text", x: 80, y: 80, width: 200, height: 30,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: "你好，标月", fontSize: 24, fontFamily: "PingFang SC", points: [] }
    ],
    diagnostics: []
  };
`;

/** 编辑态源码：文本用本地中文字体 id（PINGFANG_ID = 按族名排序后的苹方-简）。 */
const EDIT_SOURCE = `
  window.__biaoyue_excalidraw_source__ = JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "biaoyue",
    elements: [
      { id: "text-1", type: "text", x: 80, y: 80, width: 200, height: 30,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        fillStyle: "solid", strokeWidth: 2, strokeStyle: "solid", roughness: 1,
        opacity: 100, seed: 1, roundness: null, isDeleted: false,
        boundElements: null, updated: 1, link: null, locked: false,
        groupIds: [], frameId: null, index: null, version: 1, versionNonce: 1,
        fontSize: 24, fontFamily: ${PINGFANG_ID}, text: "你好，标月",
        textAlign: "left", verticalAlign: "top", containerId: null,
        originalText: "你好，标月", autoResize: true, lineHeight: 1.25 }
    ],
    appState: { viewBackgroundColor: "#ffffff" },
    files: {}
  });
`;

/** 拦截 canvas font 赋值与 fillText，拿到画布实际使用的 font 串。 */
const FONT_PROBE = `
  window.__biaoyue_font_probe__ = [];
  const proto = CanvasRenderingContext2D.prototype;
  const desc = Object.getOwnPropertyDescriptor(proto, "font");
  Object.defineProperty(proto, "font", {
    get() { return desc.get.call(this); },
    set(value) {
      window.__biaoyue_font_probe__.push(String(value));
      desc.set.call(this, value);
    },
    configurable: true
  });
`;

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

function installProbe(page: Page) {
  const state = { external: [] as string[], fontRequests: [] as string[] };
  page.on("request", (r) => {
    const url = r.url();
    const local =
      url.startsWith("http://localhost") ||
      url.startsWith("http://127.0.0.1") ||
      url.startsWith("data:") ||
      url.startsWith("blob:");
    if (!local) {
      state.external.push(url);
      if (url.includes("/fonts/") || url.endsWith(".woff2")) {
        state.fontRequests.push(url);
      }
    }
  });
  return state;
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

async function openFontPicker(page: Page) {
  await page.getByTestId("font-family-show-fonts").click();
  await expect(page.locator(".dropdown-menu.fonts")).toHaveCount(1);
}

/** CJK 判定：与补丁比较器同一口径。 */
function isCjk(text: string): boolean {
  return /[⺠-鿿가-힯豈-﫿]/.test(text);
}

/** 打开字体选择器并断言「全部中文条目索引 < 全部英文条目索引」。 */
async function expectCjkBeforeLatin(page: Page) {
  await openFontPicker(page);
  const items = await page
    .locator(".dropdown-menu.fonts .dropdown-menu-item")
    .allTextContents();
  expect(items.length).toBeGreaterThan(0);
  const cjkIndexes: number[] = [];
  const latinIndexes: number[] = [];
  items.forEach((text, index) => {
    if (isCjk(text)) cjkIndexes.push(index);
    else latinIndexes.push(index);
  });
  expect(cjkIndexes.length).toBeGreaterThan(0);
  expect(latinIndexes.length).toBeGreaterThan(0);
  expect(Math.max(...cjkIndexes)).toBeLessThan(Math.min(...latinIndexes));
  return items;
}

test("默认 Excalifont 场景：选择器全部中文条目仍排在英文之前（含 Excalifont）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: SYSTEM_FONTS });
  await page.addInitScript({ content: SCENE_EXCALIFONT });
  await page.addInitScript({ content: EDIT_SOURCE_EXCALIFONT });
  await page.addInitScript({ content: FONT_PROBE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/fonts-excalifont.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  await enterEdit(page);
  await selectTextElement(page);
  const items = await expectCjkBeforeLatin(page);

  // Excalifont 是场景在用拉丁字族，必须落在中文之后的 available 组（无独立 scene 组）。
  const excalifontIndex = items.findIndex((t) => t.includes("Excalifont"));
  expect(excalifontIndex).toBeGreaterThanOrEqual(0);
  expect(isCjk(items[excalifontIndex])).toBe(false);
  expect(Math.max(...items.map((t, i) => (isCjk(t) ? i : -1)))).toBeLessThan(
    excalifontIndex,
  );

  // 渲染不崩：画布仍按 Excalifont 出字。
  await page.keyboard.press("Escape");
  await page.waitForTimeout(600);
  const fonts = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_font_probe__?: string[] }
      ).__biaoyue_font_probe__ ?? [],
  );
  expect(fonts.some((font) => font.includes("Excalifont"))).toBe(true);
  expect(consoleErrors).toEqual([]);
});

test("字体选择器中文名优先；本地中文字体真实渲染并保存回显；零远程", async ({
  page,
}) => {
  const probe = installProbe(page);
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: SYSTEM_FONTS });
  await page.addInitScript({ content: SCENE });
  await page.addInitScript({ content: EDIT_SOURCE });
  await page.addInitScript({ content: FONT_PROBE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/fonts.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  // A-2.2：只读预览也按所选本地中文字族渲染（非回退字体）。
  await page.waitForTimeout(1200);
  const readonlyFonts = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_font_probe__?: string[] }
      ).__biaoyue_font_probe__ ?? [],
  );
  expect(
    readonlyFonts.some((font) => font.includes("PingFang SC")),
  ).toBe(true);

  await enterEdit(page);
  await selectTextElement(page);

  // A-2.1：中文 / 本地化名条目全部排在英文字族之前。
  await expectCjkBeforeLatin(page);

  // 选中「苹方-简」→ 画布 font 串含该中文族名。
  const before = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_font_probe__?: string[] }
      ).__biaoyue_font_probe__ ?? [],
  );
  await page
    .locator(".dropdown-menu.fonts .dropdown-menu-item", { hasText: "苹方-简" })
    .click();
  await expect(page.locator(".dropdown-menu.fonts")).toHaveCount(0);
  await page.waitForTimeout(800);

  const after = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_font_probe__?: string[] }
      ).__biaoyue_font_probe__ ?? [],
  );
  const newFonts = after.slice(before.length);
  expect(newFonts.length).toBeGreaterThan(0);
  expect(newFonts.some((font) => font.includes("PingFang SC"))).toBe(true);
  expect(newFonts.some((font) => font.includes("Segoe UI Emoji"))).toBe(false);

  // 保存 → fontFamily 数字 id 落盘。
  await page.getByTestId("excalidraw-save").click();
  await expect
    .poll(() => saveCalls(page).then((calls) => calls.length))
    .toBeGreaterThan(0);
  const savedFontFamilies = await page.evaluate(() => {
    const calls = (
      window as unknown as {
        __biaoyue_excalidraw_save_calls__?: { content: string }[];
      }
    ).__biaoyue_excalidraw_save_calls__;
    if (!calls?.length) return [] as (number | string | null)[];
    const last = calls[calls.length - 1];
    try {
      const parsed = JSON.parse(last.content) as {
        elements: { fontFamily?: number | string | null }[];
      };
      return parsed.elements.map((el) => el.fontFamily ?? null);
    } catch {
      return [] as (number | string | null)[];
    }
  });
  expect(savedFontFamilies).toContain(PINGFANG_ID);

  // 重开：仍选中苹方-简，且渲染 font 串含该族名。
  const probeBeforeReopen = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_font_probe__?: string[] }
      ).__biaoyue_font_probe__?.length ?? 0,
  );
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await page.getByTestId("excalidraw-edit-entry").click();
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(800);

  const afterReopen = await page.evaluate(
    () =>
      (
        window as unknown as { __biaoyue_font_probe__?: string[] }
      ).__biaoyue_font_probe__ ?? [],
  );
  const reopenFonts = afterReopen.slice(probeBeforeReopen);
  expect(reopenFonts.length).toBeGreaterThan(0);
  expect(reopenFonts.some((font) => font.includes("PingFang SC"))).toBe(true);

  // 零远程字体请求 / 零外部请求 / 无 console error。
  expect(probe.fontRequests).toEqual([]);
  expect(probe.external).toEqual([]);
  expect(consoleErrors).toEqual([]);
});

function saveCalls(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_excalidraw_save_calls__?: unknown[];
        }
      ).__biaoyue_excalidraw_save_calls__ ?? [],
  );
}
