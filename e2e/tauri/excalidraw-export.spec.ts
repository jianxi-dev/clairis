import { test, expect, type Page } from "@playwright/test";
import {
  clickMenuEdit,
  menuActionItem,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";

/**
 * 编辑态工具栏不再提供「导出 SVG / 导出 PNG」（excalidraw-editor-2 1.5 / D6）。
 *
 * 断言（功能语言）：
 * - `.excalidraw` 打开 → 编辑态 → 工具栏「导出 SVG」「导出 PNG」按钮数量严格 = 0，
 *   取消 / 保存 / 退出编辑仍在；
 * - `.excalidraw.svg` / `.excalidraw.png` 容器编辑保存仍可用：编辑画矩形 → ⌘S →
 *   落盘仍是合法 SVG / PNG 且内嵌 scene 元素 +1（回归不含回归）。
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
      __biaoyue_openFile__?: (
        path: string,
        content: string,
        title: string,
      ) => void;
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
  await clickMenuEdit(page);
  // 非活动页签常驻挂载（display:none），全局选择器会命中旧页签的隐藏画布；
  // 只认活动编辑宿主内的可见画布。
  const canvas = host(page).locator(".excalidraw canvas");
  await expect(canvas.first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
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
  } else {
    await page.keyboard.press("2");
  }
  await page.waitForTimeout(200);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.55, box.y + box.height * 0.55);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.7, {
    steps: 8,
  });
  // 官方 pointermove 走 rAF 节流：松手前等一帧让最后一次位移提交，否则新元素
  // 宽高仍是 0，松手时被官方静默丢弃（captureUpdate: NEVER，连 dirty 都不报）。
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  await page.mouse.up();
  await expect(host(page)).toHaveAttribute("data-dirty", "true");
}

/** 在页面上下文构造官方格式的 SVG / PNG 样本（mock 的编解码与 Rust 同口径）。 */
async function seedImage(page: Page, path: string, scene: unknown) {
  await page.evaluate(
    ([p, sc]) => {
      const w = window as unknown as {
        __biaoyue_excalidraw_disk__: string;
        __biaoyue_excalidraw_disk_sha__: string | null;
        __biaoyue_excalidraw_save_calls__: unknown[];
        __biaoyue_excalidraw_svg_sample__: (scene: string) => string;
        __biaoyue_excalidraw_png_sample__: (scene: string) => string;
      };
      const sceneJson = JSON.stringify(sc);
      w.__biaoyue_excalidraw_disk__ = /\.excalidraw\.png$/i.test(p as string)
        ? w.__biaoyue_excalidraw_png_sample__(sceneJson)
        : /\.excalidraw\.svg$/i.test(p as string)
          ? w.__biaoyue_excalidraw_svg_sample__(sceneJson)
          : sceneJson;
      w.__biaoyue_excalidraw_disk_sha__ = null;
      w.__biaoyue_excalidraw_save_calls__ = [];
    },
    [path, scene] as const,
  );
}

/** 读回磁盘内嵌 scene 的元素数（验证容器保存后可被识别链路再打开）。 */
async function embeddedSceneElementCount(
  page: Page,
  path: string,
): Promise<number> {
  return page.evaluate(
    async ([p]) => {
      const w = window as unknown as {
        __biaoyue_excalidraw_disk__?: string;
        __biaoyue_excalidraw_image_scene__?: (
          path: string,
          disk: string,
        ) => Promise<string | null>;
      };
      const disk = w.__biaoyue_excalidraw_disk__ ?? "";
      const scene =
        (await w.__biaoyue_excalidraw_image_scene__?.(p as string, disk)) ??
        null;
      if (!scene) return -1;
      return (JSON.parse(scene).elements as unknown[]).length;
    },
    [path] as const,
  );
}

test("编辑态工具栏：导出 SVG / 导出 PNG 按钮数量 = 0，取消 / 保存 / 退出仍在", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/board.excalidraw", SCENE);
  await openFile(page, "/Users/test/board.excalidraw");
  await enterEdit(page);

  await expect(page.getByTestId("excalidraw-export-svg")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-export-png")).toHaveCount(0);
  await expect(page.locator(".excalidraw-editor-export")).toHaveCount(0);

  // 其余编辑动作不受影响（移入官方菜单顶部三项）。
  const menu = await openExcalidrawMainMenu(page);
  await expect(menuActionItem(menu, "取消")).toHaveCount(1);
  await expect(menuActionItem(menu, "保存")).toHaveCount(1);
  await expect(menuActionItem(menu, "退出编辑")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("SVG 容器：编辑 → ⌘S 保存 → 落盘仍是合法 SVG 且内嵌 scene 元素 +1", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/board.excalidraw.svg", SCENE);
  await openFile(page, "/Users/test/board.excalidraw.svg");

  const canvas = await enterEdit(page);
  await drawRectangle(page, canvas);

  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 5000 }).toBe(1);

  const disk = await diskText(page);
  expect(disk).toContain("<svg");
  expect(disk).toContain("payload-start");
  expect(
    await embeddedSceneElementCount(page, "/Users/test/board.excalidraw.svg"),
  ).toBe(2);
});

test("PNG 容器：编辑 → ⌘S 保存 → 落盘仍是合法 PNG（签名 + 内嵌 scene 元素 +1）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await seedImage(page, "/Users/test/board.excalidraw.png", SCENE);
  await openFile(page, "/Users/test/board.excalidraw.png");

  const canvas = await enterEdit(page);
  await drawRectangle(page, canvas);
  // 保存前再等一帧：确保画布提交（导出走异步 toBlob，元素读自 scene）。
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );

  await page.keyboard.press("Meta+s");
  await expect.poll(() => saveCalls(page), { timeout: 5000 }).toBe(1);

  const disk = await diskText(page);
  const signatureOk = await page.evaluate((d) => {
    const binary = atob(d as string);
    const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (binary.length < 8) return false;
    return head.every((b, i) => binary.charCodeAt(i) === b);
  }, disk);
  expect(signatureOk).toBe(true);
  expect(
    await embeddedSceneElementCount(page, "/Users/test/board.excalidraw.png"),
  ).toBe(2);
});
