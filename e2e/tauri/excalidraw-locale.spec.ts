import { test, expect, type Page } from "@playwright/test";

/**
 * Excalidraw 引擎界面中文（excalidraw-editor-2 1.9 / D10）。
 *
 * 断言（基于真实渲染 DOM）：
 * - 编辑态：官方工具条出现中文 `aria-label`（如「选择」），默认语言 zh-CN；
 * - 只读预览：官方 `setLanguage` 把 `<html lang>` 置为 zh-CN；
 * - 全程无外部（非同源）请求、无 CSP 违规、无 console error。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DEFAULT_SCENE = `
  window.__biaoyue_excalidraw_scene__ = {
    elements: [
      { id: "rect-1", kind: "rectangle", x: 20, y: 20, width: 120, height: 60,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: null, fontSize: null, points: [] },
      { id: "text-1", kind: "text", x: 20, y: 110, width: 120, height: 24,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: "你好，标月", fontSize: 20, points: [] }
    ],
    diagnostics: []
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
  const state = { external: [] as string[], localeRequests: [] as string[] };
  page.on("request", (r) => {
    const url = r.url();
    if (
      !url.startsWith("http://localhost") &&
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("data:") &&
      !url.startsWith("blob:")
    ) {
      state.external.push(url);
    }
    if (url.includes("/locales/")) state.localeRequests.push(url);
  });
  return state;
}

test("编辑态与只读预览界面中文，语言资源本地加载且无远程请求", async ({
  page,
}) => {
  const probe = installProbe(page);
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__excalidraw_csp__ = [];
      document.addEventListener("securitypolicyviolation", (e) => {
        window.__excalidraw_csp__.push(e.violatedDirective || "unknown");
      });
    `,
  });
  await page.addInitScript({ content: DEFAULT_SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/locale.excalidraw");

  // 只读预览：官方只读画布可见，且官方 setLanguage 把 <html lang> 置为 zh-CN。
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe(
    "zh-CN",
  );

  // 进入编辑态：官方工具条出现中文 aria-label（「选择」）。
  await page.getByTestId("excalidraw-edit-entry").click();
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  const selectTool = page.getByTestId("toolbar-selection");
  await expect(selectTool).toHaveCount(1);
  await expect(selectTool).toHaveAttribute("aria-label", "选择");

  // 字体选择器 tooltip 中文（A-3.1）：官方按钮 title 取 labels.showFonts。
  // 先点选文字元素，属性面板才出现字体选择器。
  await selectTool.evaluate((el) => {
    const label = el.closest("label") ?? (el as HTMLElement);
    (label as HTMLElement).click();
  });
  const canvasBox = (await page.locator(".excalidraw canvas").first().boundingBox())!;
  await page.mouse.click(canvasBox.x + 80, canvasBox.y + 122);
  const fontPicker = page.getByTestId("font-family-show-fonts");
  await expect(fontPicker).toHaveCount(1);
  await expect(fontPicker).toHaveAttribute("title", "显示字体选择器");
  await expect(fontPicker).not.toHaveAttribute("title", /Show font picker/);

  // 抽查其它缺失键的界面文案为中文（A-3.2）：
  // 直接从官方 zh-CN 语言 chunk 读取 clearCanvas / toggleGrid / theme / hint，
  // 确认补丁注入的键为中文；工具条锁定项 aria-label 取 toolBar.lock。
  const localeUrl = `${APP_URL}/node_modules/@excalidraw/excalidraw/dist/prod/locales/zh-CN-LNUGB5OW.js`;
  const sampled = await page.evaluate(async (url) => {
    const text = await (await fetch(url)).text();
    const pick = (key: string) => {
      const m = new RegExp(`${key}:"((?:[^"\\\\]|\\\\.)*)"`).exec(text);
      return m ? m[1] : null;
    };
    return {
      clearCanvas: pick("clearCanvas"),
      toggleGrid: pick("toggleGrid"),
      theme: pick("theme"),
      hint: pick("hint"),
    };
  }, localeUrl);
  expect(sampled.clearCanvas).toBe("\\u6E05\\u7A7A\\u753B\\u5E03");
  expect(sampled.toggleGrid).toBe("\\u5207\\u6362\\u7F51\\u683C");
  expect(sampled.theme).toBe("\\u4E3B\\u9898");
  expect(sampled.hint).toBe("\\u8F93\\u5165\\u6216\\u7C98\\u8D34\\u94FE\\u63A5");
  await expect(page.getByTestId("toolbar-lock")).toHaveAttribute(
    "aria-label",
    "绘制后保持所选的工具栏状态",
  );

  // 退出编辑回只读：仍无外部请求、无 CSP 违规、无 console error。
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);

  expect(probe.external).toEqual([]);
  expect(probe.localeRequests.every((u) => u.startsWith("http://localhost"))).toBe(
    true,
  );
  const csp = await page.evaluate(
    () =>
      (window as unknown as { __excalidraw_csp__?: string[] }).__excalidraw_csp__ ??
        [],
  );
  expect(csp).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
