import { test, expect, type Page } from "@playwright/test";

/**
 * 手绘字体真实生效 + 独立「小赖字体」项移除
 * （excalidraw-editor-4 1.3 / A-3.1 A-3.2 D3）。
 *
 * 断言（功能语言）：
 * - 选文字点「手绘」按钮后，画布中文字形切到 Xiaolai 手绘笔迹（canvas 实际 font 串
 *   含 Xiaolai；document.fonts 含 Xiaolai face；与「正常」渲染像素不同）；
 * - Xiaolai 字体资源从本地 /excalidraw-assets/fonts/Xiaolai/ 加载（零远程字体请求）；
 * - 字体选择器不出现内置独立「小赖字体 / Xiaolai」项；
 * - 点击「手绘」后 fontFamily 保存为 5（Excalifont），保存重开回显。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SCENE = `
  window.__biaoyue_excalidraw_scene__ = {
    elements: [
      { id: "text-1", kind: "text", x: 80, y: 80, width: 220, height: 40,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: "你好标月", fontSize: 28, fontFamily: "2", points: [] }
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

/**
 * 拦截 canvas 2d context 的 font 赋值与 measureText/fillText，捕获画布实际使用的
 * font 串与绘制调用；并记录 document.fonts 状态。
 */
const FONT_PROBE = `
  window.__biaoyue_font_probe__ = [];
  window.__biaoyue_fill_probe__ = [];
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
  const origFill = proto.fillText;
  proto.fillText = function (text, x, y, ...rest) {
    window.__biaoyue_fill_probe__.push({ font: this.font, text: String(text) });
    return origFill.call(this, text, x, y, ...rest);
  };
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

function fontProbe(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __biaoyue_font_probe__?: string[] })
        .__biaoyue_font_probe__ ?? [],
  );
}

function fillProbe(page: Page) {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __biaoyue_fill_probe__?: { font: string; text: string }[];
        }
      ).__biaoyue_fill_probe__ ?? [],
  );
}

/** 在页面内对同一中文文本用指定 font 串绘制，返回像素签名（非空白像素数 + 哈希）。 */
async function renderSignature(page: Page, font: string): Promise<string> {
  return page.evaluate(async (f) => {
    await (window as unknown as { __biaoyue_fonts_ready__?: Promise<void> })
      .__biaoyue_fonts_ready__;
    const c = document.createElement("canvas");
    c.width = 300;
    c.height = 80;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#000000";
    ctx.font = f;
    ctx.fillText("你好标月", 4, 50);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    let count = 0;
    let hash = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 128) {
        count += 1;
        hash = (hash * 31 + i + d[i]) >>> 0;
      }
    }
    return `${count}:${hash}`;
  }, font);
}

test("手绘字体渲染中文手写字形；零远程；无独立「小赖字体」项", async ({
  page,
}) => {
  const probe = installProbe(page);
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // 本机字体不含 Xiaolai：验证内置独立「小赖字体」项不出现（本地字体分组也不含）。
  await page.addInitScript({
    content: `
      window.__biaoyue_system_fonts__ = [
        { family: "PingFang SC", localized: "苹方-简" },
        { family: "Arial", localized: "Arial" }
      ];
    `,
  });
  await page.addInitScript({ content: SCENE });
  await page.addInitScript({ content: EDIT_SOURCE });
  await page.addInitScript({ content: FONT_PROBE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/handdrawn.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  await enterEdit(page);
  await selectTextElement(page);

  // 基线：正常（Helvetica / fontFamily 2）渲染。
  await page.waitForTimeout(800);
  const beforeFonts = await fontProbe(page);
  expect(beforeFonts.length).toBeGreaterThan(0);
  const normalSignature = await renderSignature(page, `28px Helvetica, Segoe UI Emoji`);
  const normalFill = (await fillProbe(page)).filter((f) =>
    f.text.includes("你好标月"),
  );
  expect(normalFill.length).toBeGreaterThan(0);

  // 点「手绘」按钮（官方文字属性面板字体分类按钮，testid font-family-hand-drawn）。
  const handDrawn = page.getByTestId("font-family-hand-drawn");
  await expect(handDrawn).toHaveCount(1);
  const normalBtn = page.getByTestId("font-family-normal");
  const codeBtn = page.getByTestId("font-family-code");
  await expect(normalBtn).toHaveCount(1);
  await expect(codeBtn).toHaveCount(1);
  await handDrawn.click();
  await page.waitForTimeout(1500);

  // A-3.1：画布实际 font 串含 Xiaolai（手绘中文回退链）。
  const afterFonts = await fontProbe(page);
  const newFonts = afterFonts.slice(beforeFonts.length);
  expect(newFonts.length).toBeGreaterThan(0);
  expect(newFonts.some((font) => font.includes("Xiaolai"))).toBe(true);

  // 手绘字形与正常字形像素不同。
  const handDrawnSignature = await renderSignature(
    page,
    `28px Excalifont, Xiaolai, Segoe UI Emoji`,
  );
  expect(handDrawnSignature).not.toBe(normalSignature);

  // document.fonts 含 Xiaolai face 且可加载（官方切片注册成功）。
  const fontsState = await page.evaluate(async () => {
    await document.fonts.ready;
    const check = document.fonts.check('16px Xiaolai');
    const faces: string[] = [];
    document.fonts.forEach((face) => {
      if (face.family.includes("Xiaolai")) faces.push(face.family);
    });
    return { check, xiaolaiFaces: faces.length };
  });
  expect(fontsState.check).toBe(true);
  expect(fontsState.xiaolaiFaces).toBeGreaterThan(0);

  // A-3.2：字体选择器无内置独立「小赖字体 / Xiaolai」项。
  await page.getByTestId("font-family-show-fonts").click();
  await expect(page.locator(".dropdown-menu.fonts")).toHaveCount(1);
  await expect(
    page.locator(".dropdown-menu.fonts .dropdown-menu-item", {
      hasText: "小赖字体 / Xiaolai",
    }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // 保存：fontFamily 落盘为 5（Excalifont，手绘字体）。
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
  expect(savedFontFamilies).toContain(5);

  // 重开回显：仍按手绘链渲染（font 串含 Xiaolai）。
  const beforeReopen = (await fontProbe(page)).length;
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await page.getByTestId("excalidraw-edit-entry").click();
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(1200);
  const reopenFonts = (await fontProbe(page)).slice(beforeReopen);
  expect(reopenFonts.length).toBeGreaterThan(0);
  expect(reopenFonts.some((font) => font.includes("Xiaolai"))).toBe(true);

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
