import { test, expect, type Page } from "@playwright/test";
import { precompensateForDarkCanvas } from "../../src/lib/excalidrawTheme";

/**
 * excalidraw 预览官方只读渲染（excalidraw-editor-2 1.1）。
 *
 * 断言（功能语言）：
 * - 含 10+ 条带 pressures 的 freedraw 场景：预览无「项不支持元素」，官方画布可见；
 * - 亮 / 暗 / 暖主题：预览背景跟随应用当前主题背景色 `--app-bg`（scene 红色
 *   红色 viewBackgroundColor 不显示）；
 * - 预览容器全幅：max-width 为 none，宽度等于窗格内容宽度。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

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

/** 10+ 条带 pressures 的 freedraw 场景（受控节点形状）。 */
function pressureScene() {
  const elements = Array.from({ length: 12 }, (_, i) => ({
    id: `free-${i}`,
    kind: "freedraw",
    x: 20 + i * 30,
    y: 20 + (i % 3) * 40,
    width: 24,
    height: 24,
    angle: 0,
    strokeColor: "#1e1e1e",
    backgroundColor: "transparent",
    text: null,
    fontSize: null,
    points: [
      [0, 0],
      [12, 8],
      [24, 16],
    ],
    pressures: [0.1, 0.4, 0.9],
  }));
  return { elements, diagnostics: [] };
}

test("含压感笔迹的场景：预览无「项不支持元素」且官方画布可见", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_scene__ = ${JSON.stringify(
      pressureScene(),
    )};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/pressures.excalidraw");

  const viewer = page.getByTestId("excalidraw-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByTestId("excalidraw-diagnostics")).toHaveCount(0);
  await expect(viewer).not.toContainText("项不支持元素");
  // 只读：无编辑工具条。
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(0);
});

test("背景跟随应用主题色：亮/暗/暖各主题取 --app-bg，scene 红色 viewBackgroundColor 不显示", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_excalidraw_scene__ = {
        elements: [
          { id: "r1", kind: "rectangle", x: 20, y: 20, width: 120, height: 60,
            angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
            text: null, fontSize: null, points: [] }
        ],
        diagnostics: []
      };
      window.__biaoyue_excalidraw_view_bg__ = "#ff0000";
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/bg.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  // 官方把 viewBackgroundColor 画进 canvas 像素（computed style 读不到），
  // 断言只读视图宿主声明的画布底色 = 当前应用主题 `--app-bg` 计算值。
  // 暗色主题下宿主声明的是**预补偿**色（经官方 invert(93%) hue-rotate(180deg)
  // 后落在 `--app-bg`），故暗色按「预补偿 ≈ --app-bg」断言而非直接相等。
  const hostBg = () =>
    page.evaluate(() => {
      const host = document.querySelector(
        '[data-testid="excalidraw-readonly-host"]',
      ) as HTMLElement | null;
      return (host?.dataset.canvasBg ?? null)?.trim().toLowerCase() ?? null;
    });
  const appBg = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--app-bg")
        .trim()
        .toLowerCase(),
    );
  const themeOf = () =>
    page.evaluate(() => {
      const host = document.querySelector(
        '[data-testid="excalidraw-readonly-host"]',
      ) as HTMLElement | null;
      return host?.dataset.theme ?? null;
    });

  // 经状态栏主题菜单切主题（真实应用开关；状态栏默认隐藏，先唤出）。
  const setTheme = async (value: string) => {
    const hotzone = page.getByTestId("status-hotzone");
    if (await hotzone.count()) {
      await hotzone.hover();
      await expect(page.getByTestId("status-bar")).toBeVisible({
        timeout: 3000,
      });
    }
    await page.getByTestId("theme-entry").hover();
    const menu = page.getByTestId("theme-menu");
    await expect(menu).toBeVisible({ timeout: 3000 });
    await page.getByTestId(`theme-option-${value}`).click();
    await page.waitForTimeout(500);
  };

  await setTheme("light");
  await expect
    .poll(async () => (await hostBg()) === (await appBg()))
    .toBe(true);
  const lightBg = await hostBg();

  await setTheme("dark");
  expect(await themeOf()).toBe("dark");
  await expect
    .poll(async () => (await hostBg()) === precompensateForDarkCanvas(await appBg()))
    .toBe(true);
  const darkBg = await hostBg();

  await setTheme("warm");
  expect(await themeOf()).toBe("warm");
  await expect
    .poll(async () => (await hostBg()) === (await appBg()))
    .toBe(true);
  const warmBg = await hostBg();

  // 三个主题各自取自身背景色，且都不是 scene 的红色。
  expect(lightBg).toBeTruthy();
  expect(darkBg).toBeTruthy();
  expect(warmBg).toBeTruthy();
  expect(darkBg).not.toBe(lightBg);
  expect(warmBg).not.toBe(lightBg);
  expect(warmBg).not.toBe(darkBg);
  expect([lightBg, darkBg, warmBg]).not.toContain("#ff0000");
})

test("预览全幅：容器 max-width 为 none 且宽度等于窗格内容宽度", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/board.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  const metrics = await page.evaluate(() => {
    const scope = document.querySelector(
      '[data-testid="excalidraw-viewer-content"]',
    ) as HTMLElement | null;
    if (!scope) return null;
    const cs = getComputedStyle(scope);
    const r = scope.getBoundingClientRect();
    const parent = scope.parentElement as HTMLElement | null;
    const pr = parent?.getBoundingClientRect() ?? null;
    return {
      maxWidth: cs.maxWidth,
      width: Math.round(r.width),
      parentWidth: pr ? Math.round(pr.width) : null,
    };
  });
  expect(metrics).not.toBeNull();
  expect(metrics!.maxWidth).toBe("none");
  expect(metrics!.width).toBeGreaterThan(0);
  expect(Math.abs(metrics!.width - (metrics!.parentWidth ?? 0))).toBeLessThanOrEqual(2);
});
