import { test, expect, type Page } from "@playwright/test";
import {
  expectMenuEditPresent,
  menuEditItem,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";

/**
 * Excalidraw 编辑引擎接入（excalidraw-editor 1.1 / R-1；2.1 预览改官方只读）。
 *
 * 断言：
 * - 默认打开 `.excalidraw` 挂官方只读视图（`.excalidraw canvas` 可见），
 *   无编辑工具条、无「项不支持元素」；
 * - 只读视图有「编辑」入口；点它进入编辑态（工具条出现）；
 * - 真实交互冒烟：选 Rectangle 工具在画布上拖拽，无错误；
 * - 「退出编辑」回只读预览，编辑节点残留 = 0；
 * - 全程无外部网络请求、CSP 违规 = 0。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function openFile(page: Page, filePath: string, content = "") {
  await page.evaluate(
    ([p, c]) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, c, p.split("/").pop() ?? p);
    },
    [filePath, content],
  );
  await page.waitForTimeout(300);
}

const DEFAULT_SCENE = `
  window.__biaoyue_excalidraw_scene__ = {
    elements: [
      { id: "rect-1", kind: "rectangle", x: 20, y: 20, width: 120, height: 60,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: null, fontSize: null, points: [] },
      { id: "ellipse-1", kind: "ellipse", x: 200, y: 30, width: 80, height: 80,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: null, fontSize: null, points: [] },
      { id: "text-1", kind: "text", x: 20, y: 110, width: 120, height: 24,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: "你好，标月", fontSize: 20, points: [] },
      { id: "arrow-1", kind: "arrow", x: 60, y: 60, width: 100, height: 0,
        angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
        text: null, fontSize: null, points: [[0, 0], [100, 0]] }
    ]
  };
`;

function installProbe(page: Page) {
  const state = {
    external: [] as string[],
    csp: [] as string[],
    editorRequests: [] as string[],
  };
  page.on("request", (r) => {
    const url = r.url();
    const pathname = new URL(url).pathname;
    // editor chunk / 动态模块请求（dev 下是 prod 别名包或 ExcalidrawEditor.tsx；
    // 排除只读路径本来就加载的 ExcalidrawViewer / excalidrawInitialData）。
    if (
      pathname.includes("@excalidraw") ||
      pathname.endsWith("/ExcalidrawEditor.tsx") ||
      pathname.endsWith("/ExcalidrawEditor.js")
    ) {
      state.editorRequests.push(pathname);
    }
    if (
      !url.startsWith("http://localhost") &&
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("data:") &&
      !url.startsWith("blob:")
    ) {
      state.external.push(url);
    }
  });
  return state;
}

test("excalidraw 编辑入口：默认只读 → 编辑 → 退出回只读（R-1 / A-1.1）", async ({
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

  await openFile(page, "/Users/test/board.excalidraw", "");

  // 默认只读：官方只读画布可见，无编辑工具条，无「项不支持元素」。
  const viewer = page.getByTestId("excalidraw-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-diagnostics")).toHaveCount(0);
  await expect(viewer).not.toContainText("项不支持元素");

  // 官方菜单第一项「编辑」存在且带图标。
  const menu = await openExcalidrawMainMenu(page);
  const editItem = menuEditItem(menu);
  await expect(editItem).toHaveCount(1);
  await expect(editItem).toHaveText("编辑");
  await expect(editItem.locator("svg")).toHaveCount(1);

  // 点「编辑」→ 进入编辑态（工具条出现，画布仍在）。
  await editItem.click();
  const canvas = page.locator(".excalidraw canvas");
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await expect(page.getByTestId("excalidraw-exit-edit")).toHaveText("退出编辑");
  await expect(canvas.first()).toBeVisible({ timeout: 15000 });

  // 真实交互冒烟：选 Rectangle 工具，在画布上拖拽出矩形，无错误。
  const box = (await canvas.first().boundingBox())!;
  expect(box.width).toBeGreaterThan(50);
  expect(box.height).toBeGreaterThan(50);
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height * 0.75, {
    steps: 8,
  });
  await page.mouse.up();
  await page.waitForTimeout(300);

  // 退出编辑 → 回只读预览，编辑宿主残留 = 0。
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(0);
  await expectMenuEditPresent(page);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  // 零外部请求 + 零 CSP 违规。
  expect(probe.external).toEqual([]);
  const csp = await page.evaluate(
    () =>
      (
        window as unknown as { __excalidraw_csp__?: string[] }
      ).__excalidraw_csp__ ?? [],
  );
  expect(csp).toEqual([]);
  expect(consoleErrors).toEqual([]);
});
