import { test, expect, type Page } from "@playwright/test";
import {
  clickEditorMenuItem,
  clickMenuEdit,
  expectMenuEditPresent,
  menuActionItem,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";

/**
 * QG-6 集成 checkpoint（excalidraw-editor-4 2.1 / #3299 / A-8.1）。
 *
 * 逐场景真实浏览器打开（dev server + tauri mock 桥），记录 1.1–1.7 七项修正
 * 的「用户现在能看到什么」并截图；结果写 `.artifacts/3299/qg6-checkpoint.json`
 * （含 ticket `#3299` / commit / 时间戳 / 每场景截图路径）。
 *
 * 12 场景覆盖：
 * - S1 预览菜单无「保存到…」且官方项在（1.1）
 * - S2 字体选择器中文条目在英文字体前（1.2）
 * - S3 本地中文字体真实渲染（canvas font 含 PingFang）（1.2）
 * - S4 手绘 Xiaolai 渲染中文 & 选择器无独立小赖项（1.3）
 * - S5 字体分类按钮「手绘/正常/代码」中文提示（1.4）
 * - S6 保存按钮宽度稳定 + 文案恒「保存」+ spinner（1.5）
 * - S7 椭圆双击文字居中 ≤2px（1.6）
 * - S8 菱形同（1.6）
 * - S9 矩形不回归 + 保存往返 100x50（1.6）
 * - S10 编辑态跨页签保持 + 草稿（1.7）
 * - S11 addLibrary 导入条目 +1 无副本页（1.7）
 * - S12 「...」本地 dialog 导入无错误（1.7）
 *
 * 运行：PW_DEV_PORT=1428 npx playwright test --config=playwright.tauri.config.ts \
 *   --workers=1 e2e/tauri/excalidraw-editor-4-qg6-checkpoint.spec.ts
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ARTIFACT_DIR = ".artifacts/3299";
const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

/** 1.6 真实样本里的椭圆 / 菱形 / 矩形绑定文字 id。 */
const ELLIPSE_ID = "hidden_start";
const ELLIPSE_TEXT_ID = "kOMXG6gO";
const DIAMOND_ID = "hidden_decision";
const DIAMOND_TEXT_ID = "35FDhyJh";
const RECT_ID = "risk_level_box";
const RECT_TEXT_ID = "9cyJs0WE";

/** 最小合法 `.excalidrawlib`（v2：type + version + libraryItems）。 */
const LIBRARY_JSON = JSON.stringify({
  type: "excalidrawlib",
  version: 2,
  source: "biaoyue-test",
  libraryItems: [
    {
      id: "lib-item-1",
      status: "unpublished",
      created: 1,
      elements: [
        {
          id: "lib-rect-1",
          type: "rectangle",
          x: 0,
          y: 0,
          width: 100,
          height: 50,
          angle: 0,
          strokeColor: "#1e1e1e",
          backgroundColor: "transparent",
          fillStyle: "solid",
          strokeWidth: 2,
          strokeStyle: "solid",
          roughness: 1,
          opacity: 100,
          seed: 11,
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
          versionNonce: 11,
        },
      ],
    },
  ],
});

const SYSTEM_FONTS = [
  { family: "Arial", localized: "Arial" },
  { family: "PingFang SC", localized: "苹方-简" },
  { family: "Songti SC", localized: "宋体-简" },
  { family: "Helvetica", localized: "Helvetica" },
] as const;

const DEFAULT_SCENE = {
  elements: [
    {
      id: "rect-1",
      kind: "rectangle",
      x: 20,
      y: 20,
      width: 120,
      height: 60,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      text: null,
      fontSize: null,
      points: [],
    },
  ],
  diagnostics: [],
} as const;

/** 1.2 字体场景：中文字文本 + 本地中文字族。 */
const FONT_SCENE = {
  elements: [
    {
      id: "text-1",
      kind: "text",
      x: 80,
      y: 80,
      width: 200,
      height: 30,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      text: "你好，标月",
      fontSize: 24,
      fontFamily: "PingFang SC",
      points: [],
    },
  ],
  diagnostics: [],
} as const;

const FONT_SOURCE = JSON.stringify({
  type: "excalidraw",
  version: 2,
  source: "biaoyue",
  elements: [
    {
      id: "text-1",
      type: "text",
      x: 80,
      y: 80,
      width: 200,
      height: 30,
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
      fontSize: 24,
      fontFamily: 2002,
      text: "你好，标月",
      textAlign: "left",
      verticalAlign: "top",
      containerId: null,
      originalText: "你好，标月",
      autoResize: true,
      lineHeight: 1.25,
    },
  ],
  appState: { viewBackgroundColor: "#ffffff" },
  files: {},
});

/** 1.3 手绘字体场景（fontFamily 2 = Helvetica，点「手绘」后切 Excalifont）。 */
const HANDDRAWN_SCENE = {
  elements: [
    {
      id: "text-1",
      kind: "text",
      x: 80,
      y: 80,
      width: 220,
      height: 40,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      text: "你好标月",
      fontSize: 28,
      fontFamily: "2",
      points: [],
    },
  ],
  diagnostics: [],
} as const;

const HANDDRAWN_SOURCE = JSON.stringify({
  type: "excalidraw",
  version: 2,
  source: "biaoyue",
  elements: [
    {
      id: "text-1",
      type: "text",
      x: 80,
      y: 80,
      width: 220,
      height: 40,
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
      fontSize: 28,
      fontFamily: 2,
      text: "你好标月",
      textAlign: "left",
      verticalAlign: "top",
      containerId: null,
      originalText: "你好标月",
      autoResize: true,
      lineHeight: 1.25,
    },
  ],
  appState: { viewBackgroundColor: "#ffffff" },
  files: {},
});

/** 拦截 canvas font 赋值与 fillText，捕获画布实际使用的 font 串。 */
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

type ScenarioResult = {
  id: string;
  capability: string;
  status: "pass" | "fail";
  detail: string;
  screenshot: string | null;
};

const results: ScenarioResult[] = [];

function record(result: ScenarioResult) {
  results.push(result);
  const tag = result.status === "pass" ? "PASS" : "FAIL";
  console.log(
    `[QG-6] ${tag} ${result.id} ${result.capability}: ${result.detail}`,
  );
}

async function shot(page: Page, name: string): Promise<string> {
  await mkdirSync(ARTIFACT_DIR, { recursive: true });
  const file = `${ARTIFACT_DIR}/${name}.png`;
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

async function installFixtures(
  page: Page,
  opts: {
    systemFonts?: readonly { family: string; localized: string }[];
    scene?: unknown;
    source?: string;
  } = {},
) {
  await page.evaluate((o) => {
    const w = window as unknown as Record<string, unknown>;
    if (o.systemFonts) w.__biaoyue_system_fonts__ = o.systemFonts;
    if (o.scene !== undefined) w.__biaoyue_excalidraw_scene__ = o.scene;
    if (o.source !== undefined) w.__biaoyue_excalidraw_source__ = o.source;
  }, opts);
}

async function delaySaveInvoke(page: Page, ms: number) {
  await page.evaluate((delay) => {
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args?: unknown) => unknown;
        };
      }
    ).__TAURI_INTERNALS__;
    const original = internals.invoke;
    internals.invoke = function (cmd: string, args?: unknown) {
      if (cmd === "save_excalidraw_document") {
        return new Promise((resolve) => {
          setTimeout(() => resolve(original.call(internals, cmd, args)), delay);
        });
      }
      return original.call(internals, cmd, args);
    };
  }, ms);
}

async function openFile(page: Page, filePath: string) {
  await closeAllTabs(page);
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
  await page.waitForTimeout(400);
  await expectMenuEditPresent(page);
}

async function closeAllTabs(page: Page) {
  await page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { path: string }>;
            forceCloseTab: (id: string) => void;
          };
        };
      }
    ).__biaoyue_store__?.getState();
    if (!store) return;
    for (const id of Object.keys(store.tabs)) store.forceCloseTab(id);
  });
  await page.waitForTimeout(250);
}

async function enterEdit(page: Page) {
  await clickMenuEdit(page);
  await expect(
    page
      .locator(".excalidraw-editor-canvas .excalidraw canvas.interactive")
      .first(),
  ).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
  await page.waitForTimeout(900);
}

async function waitPreviewReady(page: Page) {
  await expect(
    page.locator(
      '[data-testid="excalidraw-readonly-host"][data-status="ready"]',
    ),
  ).toHaveCount(1, { timeout: 20000 });
}

function diskText(page: Page): Promise<string | null> {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_disk__?: string | null })
        .__biaoyue_excalidraw_disk__ ?? null,
  );
}

function sceneOf(text: string) {
  return JSON.parse(text) as { elements: Array<Record<string, unknown>> };
}

function readEditorAppState(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector(
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    ) as HTMLCanvasElement | null;
    if (!canvas) return null;
    const key = Object.keys(canvas).find(
      (k) =>
        k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance"),
    );
    if (!key) return null;
    let fiber = (canvas as unknown as Record<string, unknown>)[key] as
      Record<string, unknown> | undefined;
    for (let i = 0; fiber && i < 80; i++) {
      const stateNode = fiber.stateNode as Record<string, unknown> | undefined;
      const state = stateNode?.state as Record<string, unknown> | undefined;
      if (state && typeof state.zoom === "object" && "scrollX" in state) {
        return {
          scrollX: state.scrollX as number,
          scrollY: state.scrollY as number,
          zoom: (state.zoom as { value: number }).value,
        };
      }
      fiber = fiber.return as Record<string, unknown> | undefined;
    }
    return null;
  });
}

function toScreen(
  box: { x: number; y: number },
  appState: { scrollX: number; scrollY: number; zoom: number },
  sx: number,
  sy: number,
) {
  return {
    x: box.x + (sx + appState.scrollX) * appState.zoom,
    y: box.y + (sy + appState.scrollY) * appState.zoom,
  };
}

function centerOffset(
  container: Record<string, unknown>,
  text: Record<string, unknown>,
) {
  const cx = Number(container.x) + Number(container.width) / 2;
  const cy = Number(container.y) + Number(container.height) / 2;
  const tx = Number(text.x) + Number(text.width) / 2;
  const ty = Number(text.y) + Number(text.height) / 2;
  return { dx: tx - cx, dy: ty - cy };
}

async function wysiwygCenter(page: Page) {
  return page.evaluate(() => {
    const ta = document.querySelector(
      "textarea.excalidraw-wysiwyg",
    ) as HTMLTextAreaElement | null;
    if (!ta) return null;
    const r = ta.getBoundingClientRect();
    return { cx: r.x + r.width / 2, cy: r.y + r.height / 2 };
  });
}

function fontProbe(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_font_probe__?: string[] })
        .__biaoyue_font_probe__ ?? [],
  );
}

function saveCalls(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_excalidraw_save_calls__?: unknown[] })
        .__biaoyue_excalidraw_save_calls__?.length ?? 0,
  );
}

function browserTabs(page: Page) {
  return page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { fileKind: string; path: string }>;
          };
        };
      }
    ).__biaoyue_store__;
    return Object.values(store.getState().tabs)
      .filter((t) => t.fileKind === "browser")
      .map((t) => t.path);
  });
}

async function openLibrarySidebar(page: Page) {
  const trigger = page.locator(".default-sidebar-trigger");
  await expect(trigger).toHaveCount(1);
  await trigger.click();
  await expect(page.locator(".library-menu-browse-button")).toHaveCount(1);
}

test("QG-6 集成 checkpoint：1.1–1.7 七项修正的 12 个用户可见能力面（#3299 / A-8.1）", async ({
  page,
}) => {
  test.setTimeout(600000);
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_system_fonts__ = ${JSON.stringify(SYSTEM_FONTS)};`,
  });
  await page.addInitScript({ content: FONT_PROBE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // ---- S1：预览菜单无「保存到…」且官方项在（1.1）----
  {
    await installFixtures(page, { scene: DEFAULT_SCENE });
    await openFile(page, "/Users/test/qg6-menu.excalidraw");
    await waitPreviewReady(page);
    await page.getByTestId("main-menu-trigger").click();
    const menu = page.getByTestId("dropdown-menu");
    await expect(menu).toBeVisible();
    const menuText = (await menu.innerText()).trim();
    const hasSaveTo = /保存到/.test(menuText);
    const hasExport = /导出图片/.test(menuText);
    const hasHelp = /帮助|快捷键/.test(menuText);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const shotPath = await shot(page, "s1-preview-menu-no-save-to");
    expect(!hasSaveTo && hasExport && hasHelp).toBe(true);
    record({
      id: "S1",
      capability: "预览菜单无「保存到…」且官方项在（1.1）",
      status: "pass",
      detail: `只读预览官方菜单：「保存到」=${hasSaveTo}（应 false）、「导出图片」=${hasExport}（应 true）、「帮助/快捷键」=${hasHelp}（应 true）`,
      screenshot: shotPath,
    });
  }

  // ---- S2：字体选择器中文条目在英文字体前（1.2）----
  {
    await installFixtures(page, {
      systemFonts: SYSTEM_FONTS,
      scene: FONT_SCENE,
      source: FONT_SOURCE,
    });
    await openFile(page, "/Users/test/qg6-fonts.excalidraw");
    await enterEdit(page);
    const selectTool = page.getByTestId("toolbar-selection");
    await selectTool.evaluate((el) => {
      const label = el.closest("label") ?? (el as HTMLElement);
      (label as HTMLElement).click();
    });
    await page.keyboard.press("ControlOrMeta+a");
    const fontPicker = page.getByTestId("font-family-show-fonts");
    await expect(fontPicker).toHaveCount(1);
    await fontPicker.click();
    await expect(page.locator(".dropdown-menu.fonts")).toHaveCount(1);
    const items = await page
      .locator(".dropdown-menu.fonts .dropdown-menu-item")
      .allTextContents();
    const isCjk = (t: string) => /[⺠-鿿가-힯豈-﫿]/.test(t);
    const cjkIdx = items
      .map((t, i) => (isCjk(t) ? i : -1))
      .filter((i) => i >= 0);
    const latinIdx = items
      .map((t, i) => (isCjk(t) ? -1 : i))
      .filter((i) => i >= 0);
    const ok = cjkIdx.length > 0 && Math.max(...cjkIdx) < Math.min(...latinIdx);
    const shotPath = await shot(page, "s2-font-picker-cjk-first");
    expect(ok).toBe(true);
    record({
      id: "S2",
      capability: "字体选择器中文条目在英文字体前（1.2）",
      status: "pass",
      detail: `选择器条目 ${items.length} 个；中文 ${cjkIdx.length} 个最大索引 ${Math.max(...cjkIdx)} < 英文最小索引 ${Math.min(...latinIdx)}`,
      screenshot: shotPath,
    });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }

  // ---- S3：本地中文字体真实渲染（canvas font 含 PingFang）（1.2）----
  {
    await installFixtures(page, {
      systemFonts: SYSTEM_FONTS,
      scene: FONT_SCENE,
      source: FONT_SOURCE,
    });
    await openFile(page, "/Users/test/qg6-font-render.excalidraw");
    await page.waitForTimeout(1500);
    const fonts = await fontProbe(page);
    const hasPingFang = fonts.some((f) => f.includes("PingFang SC"));
    const shotPath = await shot(page, "s3-local-cjk-font-render");
    expect(hasPingFang).toBe(true);
    record({
      id: "S3",
      capability: "本地中文字体真实渲染（canvas font 含 PingFang）（1.2）",
      status: "pass",
      detail: `只读预览 canvas font 串含 PingFang SC=${hasPingFang}（共 ${fonts.length} 条 font 赋值）`,
      screenshot: shotPath,
    });
  }

  // ---- S4：手绘 Xiaolai 渲染中文 & 选择器无独立小赖项（1.3）----
  {
    await installFixtures(page, {
      systemFonts: SYSTEM_FONTS,
      scene: HANDDRAWN_SCENE,
      source: HANDDRAWN_SOURCE,
    });
    await openFile(page, "/Users/test/qg6-handdrawn.excalidraw");
    await enterEdit(page);
    const selectTool = page.getByTestId("toolbar-selection");
    await selectTool.evaluate((el) => {
      const label = el.closest("label") ?? (el as HTMLElement);
      (label as HTMLElement).click();
    });
    await page.keyboard.press("ControlOrMeta+a");
    await page.waitForTimeout(800);
    const before = await fontProbe(page);
    const handDrawn = page.getByTestId("font-family-hand-drawn");
    await expect(handDrawn).toHaveCount(1);
    await handDrawn.click();
    await page.waitForTimeout(1500);
    const after = await fontProbe(page);
    const newFonts = after.slice(before.length);
    const hasXiaolai = newFonts.some((f) => f.includes("Xiaolai"));
    await page.getByTestId("font-family-show-fonts").click();
    await expect(page.locator(".dropdown-menu.fonts")).toHaveCount(1);
    const xiaolaiItem = await page
      .locator(".dropdown-menu.fonts .dropdown-menu-item", {
        hasText: "小赖字体 / Xiaolai",
      })
      .count();
    const shotPath = await shot(page, "s4-handdrawn-xiaolai-render");
    expect(hasXiaolai).toBe(true);
    expect(xiaolaiItem).toBe(0);
    record({
      id: "S4",
      capability: "手绘 Xiaolai 渲染中文 & 选择器无独立小赖项（1.3）",
      status: "pass",
      detail: `点「手绘」后 canvas font 含 Xiaolai=${hasXiaolai}（新增 ${newFonts.length} 条）；选择器独立「小赖字体 / Xiaolai」项=${xiaolaiItem}（应 0）`,
      screenshot: shotPath,
    });
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
  }

  // ---- S5：字体分类按钮「手绘/正常/代码」中文提示（1.4）----
  {
    await installFixtures(page, {
      scene: HANDDRAWN_SCENE,
      source: HANDDRAWN_SOURCE,
    });
    await openFile(page, "/Users/test/qg6-font-category.excalidraw");
    await enterEdit(page);
    const selectTool = page.getByTestId("toolbar-selection");
    await selectTool.evaluate((el) => {
      const label = el.closest("label") ?? (el as HTMLElement);
      (label as HTMLElement).click();
    });
    await page.keyboard.press("ControlOrMeta+a");
    await page.waitForTimeout(500);
    const hints = await page.evaluate(() => {
      const ids = [
        "font-family-hand-drawn",
        "font-family-normal",
        "font-family-code",
      ];
      const out: Record<string, string[]> = {};
      for (const id of ids) {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!el) continue;
        const vals: string[] = [];
        for (const a of ["title", "aria-label"]) {
          const v = el.getAttribute(a);
          if (v) vals.push(v);
        }
        const t = (el.textContent ?? "").trim();
        if (t) vals.push(t);
        out[id] = vals;
      }
      return out;
    });
    const flat = Object.values(hints).flat().join(" ");
    const zhOk =
      flat.includes("手绘") && flat.includes("正常") && flat.includes("代码");
    const enResidue = /Hand-drawn|Normal|Code/.test(flat);
    const shotPath = await shot(page, "s5-font-category-zh-hints");
    expect(zhOk && !enResidue).toBe(true);
    record({
      id: "S5",
      capability: "字体分类按钮「手绘/正常/代码」中文提示（1.4）",
      status: "pass",
      detail: `三按钮提示含「手绘/正常/代码」=${zhOk}；英文残留=${enResidue}（应 false）`,
      screenshot: shotPath,
    });
  }

  // ---- S6：菜单「保存」项保存中态宽度稳定 + 文案「保存中…」（1.5 / 1.2）----
  {
    await installFixtures(page, { scene: DEFAULT_SCENE });
    await delaySaveInvoke(page, 300);
    await openFile(page, "/Users/test/qg6-save-button.excalidraw");
    await enterEdit(page);
    const menu = await openExcalidrawMainMenu(page);
    const btn = menuActionItem(menu, "保存");
    await expect(btn).toHaveCount(1);
    const idle = (await btn.boundingBox())!;
    await btn.click();
    // 点击后官方 onSelect 关闭菜单，保存中态需重新展开菜单断言。
    const menuSaving = await openExcalidrawMainMenu(page);
    await expect(menuActionItem(menuSaving, "保存中…")).toHaveCount(1);
    const saving = (await menuActionItem(menuSaving, "保存中…").boundingBox())!;
    const delta = Math.abs(saving.width - idle.width);
    const textDuring = (
      await menuActionItem(menuSaving, "保存中…").innerText()
    ).trim();
    await expect(menuActionItem(menuSaving, "保存")).toHaveCount(1, {
      timeout: 5000,
    });
    const shotPath = await shot(page, "s6-save-button-stable");
    expect(delta).toBeLessThanOrEqual(1);
    expect(textDuring).toBe("保存中…");
    record({
      id: "S6",
      capability: "保存入口保存中态宽度稳定 + 文案「保存中…」（1.5 / 1.2）",
      status: "pass",
      detail: `保存 ${idle.width.toFixed(1)}px → 保存中 ${saving.width.toFixed(1)}px（Δ${delta.toFixed(2)}px ≤1px）；保存中文案=${textDuring}；保存后回到「保存」`,
      screenshot: shotPath,
    });
  }

  // ---- S7 / S8 / S9：椭圆 / 菱形 / 矩形双击文字居中（1.6）----
  {
    const disk = readFileSync(DAZUKA_PATH, "utf8");
    const scene = sceneOf(disk);
    await page.evaluate((text) => {
      (
        window as unknown as Record<string, unknown>
      ).__biaoyue_excalidraw_disk__ = text;
    }, disk);
    await openFile(page, "/Users/test/qg6-dazuka.excalidraw");
    await enterEdit(page);
    const canvas = page.locator(
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    );
    const box = (await canvas.boundingBox())!;
    const appState = (await readEditorAppState(page))!;

    const cases = [
      {
        id: "S7",
        label: "椭圆",
        containerId: ELLIPSE_ID,
        textId: ELLIPSE_TEXT_ID,
        shot: "s7-ellipse-dblclick-center",
      },
      {
        id: "S8",
        label: "菱形",
        containerId: DIAMOND_ID,
        textId: DIAMOND_TEXT_ID,
        shot: "s8-diamond-dblclick-center",
      },
    ] as const;

    for (const c of cases) {
      const container = sceneOf((await diskText(page))!).elements.find(
        (e) => e.id === c.containerId,
      )!;
      expect([container.width, container.height]).toEqual([100, 50]);
      const p = toScreen(
        box,
        appState,
        Number(container.x) + Number(container.width) / 2,
        Number(container.y) + Number(container.height) / 2,
      );
      await page.mouse.dblclick(p.x, p.y);
      await expect(page.locator(".excalidraw-wysiwyg")).toHaveCount(1);
      const wys = await wysiwygCenter(page);
      const dx = Math.abs(wys!.cx - p.x);
      const dy = Math.abs(wys!.cy - p.y);
      const shotPath = await shot(page, c.shot);
      expect(dx).toBeLessThanOrEqual(2);
      expect(dy).toBeLessThanOrEqual(2);
      record({
        id: c.id,
        capability: `${c.label}双击文字居中 ≤2px（1.6）`,
        status: "pass",
        detail: `${c.label}(100x50) 双击后文字编辑框中心偏移 dx=${dx.toFixed(2)}px dy=${dy.toFixed(2)}px（≤2px）`,
        screenshot: shotPath,
      });
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }

    // S9：矩形不回归 + 保存往返 100x50（椭圆 / 菱形保存后尺寸不变）。
    await clickEditorMenuItem(page, "保存");
    await expect
      .poll(async () => (await diskText(page)) !== disk, { timeout: 5000 })
      .toBe(true);
    const saved = sceneOf((await diskText(page))!);
    const e = saved.elements.find((x) => x.id === ELLIPSE_ID)!;
    const d = saved.elements.find((x) => x.id === DIAMOND_ID)!;
    const r = saved.elements.find((x) => x.id === RECT_ID)!;
    const et = saved.elements.find((x) => x.id === ELLIPSE_TEXT_ID)!;
    const dt = saved.elements.find((x) => x.id === DIAMOND_TEXT_ID)!;
    const eOff = centerOffset(e, et);
    const dOff = centerOffset(d, dt);
    const shotPath = await shot(page, "s9-rect-no-regression-roundtrip");
    const ok =
      [e.width, e.height].join("x") === "100x50" &&
      [d.width, d.height].join("x") === "100x50" &&
      [r.width, r.height].join("x") === "180x50" &&
      Math.abs(eOff.dx) <= 2 &&
      Math.abs(eOff.dy) <= 2 &&
      Math.abs(dOff.dx) <= 2 &&
      Math.abs(dOff.dy) <= 2 &&
      !String(et.text).includes("\n") &&
      !String(dt.text).includes("\n");
    expect(ok).toBe(true);
    record({
      id: "S9",
      capability: "矩形不回归 + 保存往返 100x50（1.6）",
      status: "pass",
      detail: `保存往返：椭圆 ${e.width}x${e.height}（偏移 ${eOff.dx.toFixed(2)},${eOff.dy.toFixed(2)}）、菱形 ${d.width}x${d.height}（偏移 ${dOff.dx.toFixed(2)},${dOff.dy.toFixed(2)}）、矩形 ${r.width}x${r.height}；文字单行=${!String(et.text).includes("\n") && !String(dt.text).includes("\n")}`,
      screenshot: shotPath,
    });
  }

  // ---- S10：编辑态跨页签保持 + 草稿（1.7）----
  {
    await installFixtures(page, { scene: DEFAULT_SCENE });
    await openFile(page, "/Users/test/qg6-keep-edit.excalidraw");
    await enterEdit(page);
    const canvas = page.locator(
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    );
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.75, {
      steps: 8,
    });
    await page.mouse.up();
    await page.waitForTimeout(500);
    await openLibrarySidebar(page);
    const browse = page.locator(".library-menu-browse-button");
    const before = await browserTabs(page);
    await browse.click();
    await expect
      .poll(async () => (await browserTabs(page)).length)
      .toBe(before.length + 1);
    await page.evaluate(() => {
      const store = (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              tabs: Record<string, { path: string | null }>;
              switchTab: (id: string) => void;
            };
          };
        }
      ).__biaoyue_store__.getState();
      const board = Object.values(store.tabs).find(
        (t) => t.path === "/Users/test/qg6-keep-edit.excalidraw",
      );
      if (board) store.switchTab(board.id);
    });
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
    await expect(page.getByTestId("excalidraw-readonly-host")).toHaveCount(0);
    const shotPath = await shot(page, "s10-cross-tab-keeps-edit");
    record({
      id: "S10",
      capability: "编辑态跨页签保持 + 草稿（1.7）",
      status: "pass",
      detail: `切到素材库浏览器页签再切回：编辑宿主=1、只读宿主=0（仍编辑态）；浏览器页签数 ${before.length}→${before.length + 1}`,
      screenshot: shotPath,
    });
  }

  // ---- S11：addLibrary 导入条目 +1 无副本页（1.7）----
  {
    await installFixtures(page, { scene: DEFAULT_SCENE });
    await openFile(page, "/Users/test/qg6-addlib.excalidraw");
    await enterEdit(page);
    await openLibrarySidebar(page);
    await expect(page.locator(".library-unit")).toHaveCount(0);
    const browse = page.locator(".library-menu-browse-button");
    await browse.click();
    await expect
      .poll(async () => (await browserTabs(page)).length)
      .toBeGreaterThan(0);
    const tabId = await page.evaluate(() => {
      const store = (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              tabs: Record<string, { fileKind: string; path: string }>;
            };
          };
        }
      ).__biaoyue_store__.getState();
      const browser = Object.values(store.tabs).find(
        (t) => t.fileKind === "browser",
      );
      return browser?.id ?? "";
    });
    const libUrl = "https://example.com/test.excalidrawlib";
    await page.route(libUrl, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: LIBRARY_JSON,
      });
    });
    await page.evaluate(
      ([id, url]) => {
        (
          window as unknown as {
            __mock_emit__: (event: string, payload: unknown) => void;
          }
        ).__mock_emit__("browser://bridge", {
          tabId: id,
          type: "addLibrary",
          payload: { libraryUrl: url, idToken: null },
        });
      },
      [tabId, libUrl],
    );
    await page.evaluate(() => {
      const store = (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              tabs: Record<string, { path: string | null }>;
              switchTab: (id: string) => void;
            };
          };
        }
      ).__biaoyue_store__.getState();
      const board = Object.values(store.tabs).find(
        (t) => t.path === "/Users/test/qg6-addlib.excalidraw",
      );
      if (board) store.switchTab(board.id);
    });
    await expect(page.locator(".library-unit")).toHaveCount(1, {
      timeout: 15000,
    });
    const tabs = await browserTabs(page);
    const noCopy = !tabs.some((p) =>
      p.includes("example.com/test.excalidrawlib"),
    );
    const shotPath = await shot(page, "s11-addlibrary-imported");
    expect(noCopy).toBe(true);
    record({
      id: "S11",
      capability: "addLibrary 导入条目 +1 无副本页（1.7）",
      status: "pass",
      detail: `addLibrary 桥导入后素材库条目=1；浏览器页签未出现本应用副本页=${noCopy}`,
      screenshot: shotPath,
    });
  }

  // ---- S12：「...」本地 dialog 导入无错误（1.7）----
  {
    await installFixtures(page, { scene: DEFAULT_SCENE });
    await openFile(page, "/Users/test/qg6-local-lib.excalidraw");
    await enterEdit(page);
    await openLibrarySidebar(page);
    const libPath = "/Users/test/assets/test.excalidrawlib";
    await page.evaluate(
      ([p, text]) => {
        const w = window as unknown as Record<string, unknown>;
        (
          w as { __biaoyue_disk_contents__: Record<string, string> }
        ).__biaoyue_disk_contents__ = { [p]: text };
        (w as { __tauri_dialog_stub__: string }).__tauri_dialog_stub__ = p;
      },
      [libPath, LIBRARY_JSON],
    );
    const dots = page.locator(
      '.library-menu-dropdown-container [data-testid="dropdown-menu-button"]',
    );
    await expect(dots).toHaveCount(1);
    await dots.click();
    const load = page.getByTestId("lib-dropdown--load");
    await expect(load).toHaveCount(1);
    await load.click();
    await expect
      .poll(async () => {
        return page.evaluate(
          () =>
            (window as unknown as { __biaoyue_dialog_calls__?: unknown[] })
              .__biaoyue_dialog_calls__?.length ?? 0,
        );
      })
      .toBeGreaterThan(0);
    await expect(page.locator(".library-unit")).toHaveCount(1, {
      timeout: 15000,
    });
    await expect(page.getByTestId("excalidraw-editor-alert")).toHaveCount(0);
    const hostText = await page
      .getByTestId("excalidraw-editor-host")
      .innerText();
    const noError = !hostText.includes("无法加载素材库");
    const shotPath = await shot(page, "s12-local-dialog-import");
    expect(noError).toBe(true);
    record({
      id: "S12",
      capability: "「...」本地 dialog 导入无错误（1.7）",
      status: "pass",
      detail: `系统文件选择被调用；导入后素材库条目=1；无「无法加载素材库」错误=${noError}`,
      screenshot: shotPath,
    });
  }

  const realErrors = consoleErrors.filter(
    (e) => !e.includes("ERR_UNKNOWN_URL_SCHEME") && !e.includes("createRoot()"),
  );
  expect(realErrors).toEqual([]);

  const commit = process.env.GIT_COMMIT_SHA ?? "unknown";
  const payload = {
    checkpoint: "QG-6",
    ticket: "#3299",
    change: "excalidraw-editor-4",
    task: "2.1",
    commit: commit,
    timestamp: new Date().toISOString(),
    baseline: "origin/main",
    scenarios: results,
    summary: {
      total: results.length,
      passed: results.filter((r) => r.status === "pass").length,
      failed: results.filter((r) => r.status === "fail").length,
    },
  };
  await mkdirSync(ARTIFACT_DIR, { recursive: true });
  writeFileSync(
    `${ARTIFACT_DIR}/qg6-checkpoint.json`,
    JSON.stringify(payload, null, 2),
  );
  console.log(
    `[QG-6] checkpoint 写入 ${ARTIFACT_DIR}/qg6-checkpoint.json（${payload.summary.passed}/${payload.summary.total} 通过）`,
  );
  expect(payload.summary.failed).toBe(0);
});
