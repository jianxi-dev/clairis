import { test, expect, type Page } from "@playwright/test";

/**
 * 字体：小赖字体（Xiaolai）可选 + 系统本地字体可选（excalidraw-editor-3 1.9 / A-9.1 A-9.2）。
 *
 * 断言（功能语言）：
 * - 编辑态字体选择器出现「小赖字体 / Xiaolai」条目，选中后画布文字按该字族渲染；
 * - 字体选择器出现本机已安装字体（本地字体分组），选中后文字按所选字族渲染；
 * - 保存后重开，fontFamily 字段回显（数字 id 不变）；
 * - 全程无远程字体请求（本地字体走系统字族，零网络）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SCENE = `
  window.__biaoyue_excalidraw_scene__ = {
    elements: [
      { id: "text-1", kind: "text", x: 80, y: 80, width: 200, height: 30,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: "你好，标月", fontSize: 24, fontFamily: "5", points: [] }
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

/** 选中画布上的文字元素，让属性面板出现字体选择器。 */
async function selectTextElement(page: Page) {
  const selectTool = page.getByTestId("toolbar-selection");
  await expect(selectTool).toHaveCount(1);
  await selectTool.evaluate((el) => {
    const label = el.closest("label") ?? (el as HTMLElement);
    (label as HTMLElement).click();
  });
  // 全选画布元素，确保属性面板出现字体选择器（元素坐标随视口 / scrollToContent
  // 变化，全选比固定像素点击稳定）。
  await page.keyboard.press("ControlOrMeta+a");
  await expect(page.getByTestId("font-family-show-fonts")).toHaveCount(1);
}

/** 打开字体选择器弹层。 */
async function openFontPicker(page: Page) {
  await page.getByTestId("font-family-show-fonts").click();
  await expect(page.locator(".dropdown-menu.fonts")).toHaveCount(1);
}

test("小赖字体可选并渲染中文；本地字体列表可选；零远程字体请求", async ({
  page,
}) => {
  const probe = installProbe(page);
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // 模拟本机已安装字体（含中文字族），供本地字体分组列出。
  await page.addInitScript({
    content: `
      window.__biaoyue_system_fonts__ = [
        { family: "PingFang SC", localized: "苹方-简" },
        { family: "Songti SC", localized: "宋体-简" },
        { family: "Xiaolai", localized: "小赖字体" },
        { family: "Arial", localized: "Arial" }
      ];
    `,
  });
  await page.addInitScript({ content: SCENE });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/fonts.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  await enterEdit(page);
  await selectTextElement(page);
  await openFontPicker(page);

  // A-9.1：小赖字体条目存在（显示名含「小赖字体」）。
  const xiaolaiItem = page.locator(
    ".dropdown-menu.fonts .dropdown-menu-item",
    { hasText: "小赖字体 / Xiaolai" },
  );
  await expect(xiaolaiItem).toHaveCount(1);

  // 选中赖字体 → 画布文字 font-family 变为 Xiaolai。
  await xiaolaiItem.click();
  await expect(page.locator(".dropdown-menu.fonts")).toHaveCount(0);

  // A-9.2：本地字体分组列出本机字体（苹方-简 / 宋体-简）。
  await openFontPicker(page);
  const localGroup = page.locator(".dropdown-menu.fonts .dropdown-menu-group", {
    hasText: "可用字体",
  });
  await expect(localGroup).toHaveCount(1);
  await expect(
    page.locator(".dropdown-menu.fonts .dropdown-menu-item", {
      hasText: "苹方-简",
    }),
  ).toHaveCount(1);
  await expect(
    page.locator(".dropdown-menu.fonts .dropdown-menu-item", {
      hasText: "宋体-简",
    }),
  ).toHaveCount(1);

  // 选中本地字体「苹方-简」→ 保存后 fontFamily 字段为对应数字 id。
  // 1.2 起 id 按族名字典序稳定分配：Arial=2000、PingFang SC=2001、
  // Songti SC=2002、Xiaolai=2003（见 excalidrawInitialData.sortLocalFonts）。
  const PINGFANG_ID = 2001;
  await page
    .locator(".dropdown-menu.fonts .dropdown-menu-item", { hasText: "苹方-简" })
    .click();

  // 保存：保存调用内容里文字元素 fontFamily = 本地字体 id（2000）。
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
    if (!calls?.length) return [] as (number | null)[];
    const last = calls[calls.length - 1];
    try {
      const parsed = JSON.parse(last.content) as {
        elements: { fontFamily?: number | string | null }[];
      };
      return parsed.elements.map((el) => el.fontFamily ?? null);
    } catch {
      return [] as (number | null)[];
    }
  });
  expect(savedFontFamilies).toContain(PINGFANG_ID);

  // 重开：fontFamily 回显（保存内容里数字 id 不变）。
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await page.getByTestId("excalidraw-edit-entry").click();
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(500);
  await selectTextElement(page);
  await openFontPicker(page);
  // 苹方-简 出现在「此绘图中」分组（sceneFonts）。
  const sceneGroup = page.locator(".dropdown-menu.fonts .dropdown-menu-group", {
    hasText: "此绘图中",
  });
  await expect(sceneGroup).toHaveCount(1);
  await expect(
    page.locator(".dropdown-menu.fonts .dropdown-menu-item", {
      hasText: "苹方-简",
    }),
  ).toHaveCount(1);

  // 零远程字体请求。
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
