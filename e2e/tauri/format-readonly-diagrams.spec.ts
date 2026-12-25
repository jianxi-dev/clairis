import { test, expect } from "@playwright/test";
import { expectNoModeToggleInMenu } from "../helpers/pane-mode";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

async function openFile(
  page: import("@playwright/test").Page,
  path: string,
  content: string,
) {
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
    [path, content],
  );
  await page.waitForTimeout(300);
}

test("打开 .xmind 路由到只读大纲 viewer（根 / 子 / 孙主题可见，不进 CM6）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/mind.xmind", "");

  const viewer = page.getByTestId("xmind-viewer");
  await expect(viewer).toHaveCount(1);
  const titles = viewer.getByTestId("xmind-topic-title");
  await expect(titles).toHaveCount(4);
  await expect(titles.nth(0)).toHaveText("根标题");
  await expect(titles.nth(1)).toHaveText("子主题一");
  await expect(titles.nth(2)).toHaveText("孙主题");
  await expect(titles.nth(3)).toHaveText("子主题二");

  // 只读：CM6 容器隐藏且未装载内容、无 contenteditable / 文本输入控件
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
  await expect(cm.locator(".cm-content")).toHaveText("");
  await expect(page.locator("textarea")).toHaveCount(0);

  // 页签无编辑 / 源码切换入口（模式按钮隐藏，与媒体类同构）
  await expectNoModeToggleInMenu(page);
});

test("打开 .excalidraw 路由到官方只读画布（画布可见、无编辑工具条，不进 CM6）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/board.excalidraw", "");

  const viewer = page.getByTestId("excalidraw-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  // 只读：无编辑工具条、无「项不支持元素」、无输入控件
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-diagnostics")).toHaveCount(0);
  await expect(page.locator("textarea")).toHaveCount(0);
  await expectNoModeToggleInMenu(page);

  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
  await expect(cm.locator(".cm-content")).toHaveText("");
});

test("打开 .drawio 路由到官方 viewer 沙箱（iframe 渲染，不进 CM6）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/flow.drawio", "");

  const viewer = page.getByTestId("drawio-viewer");
  await expect(viewer).toHaveCount(1);
  // 官方 viewer 沙箱：sandbox iframe（非自研 SVG）。
  const frame = page.getByTestId("drawio-frame");
  await expect(frame).toHaveCount(1);
  const sandbox = await frame.getAttribute("sandbox");
  expect(sandbox).toBe("allow-scripts");
  // 自研 SVG 渲染路径存活数 = 0（A-9.3）。
  await expect(page.getByTestId("drawio-svg")).toHaveCount(0);
  // 页清单可见（mock 默认两页）。
  await expect(page.getByTestId("drawio-page-tab")).toHaveCount(2);

  await expect(page.locator("textarea")).toHaveCount(0);
  await expectNoModeToggleInMenu(page);

  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
  await expect(cm.locator(".cm-content")).toHaveText("");
});

test("损坏三格式显示可读错误态（不崩、不显示二进制）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_xmind_fail__ = ["/Users/test/broken.xmind"];
      window.__biaoyue_excalidraw_fail__ = ["/Users/test/broken.excalidraw"];
      window.__biaoyue_drawio_fail__ = ["/Users/test/broken.drawio"];
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/broken.xmind", "");
  await expect(page.getByTestId("xmind-viewer")).toContainText(
    "不是有效的 XMind 思维导图",
  );

  await openFile(page, "/Users/test/broken.excalidraw", "");
  await expect(page.getByTestId("excalidraw-viewer")).toContainText(
    "不是有效的 Excalidraw 画布",
  );

  await openFile(page, "/Users/test/broken.drawio", "");
  await expect(page.getByTestId("drawio-viewer")).toContainText(
    "不是有效的 Draw.io 图",
  );

  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
});

test("三格式页签不可保存（Cmd+S 不写盘）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  const cases = [
    { path: "/Users/test/mind.xmind", testid: "xmind-viewer" },
    { path: "/Users/test/board.excalidraw", testid: "excalidraw-viewer" },
    { path: "/Users/test/flow.drawio", testid: "drawio-viewer" },
  ];

  for (const c of cases) {
    await openFile(page, c.path, "");
    await expect(page.getByTestId(c.testid)).toHaveCount(1);

    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__saved_files__ = {};
      w.__save_calls__ = [];
    });
    await page.keyboard.press("Meta+s");
    await page.waitForTimeout(400);

    const saved = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return (w.__save_calls__ as unknown[])?.length ?? 0;
    });
    expect(saved).toBe(0);
  }
});

test("excalidraw 官方只读：画布可见、主题背景两色、无「项不支持元素」", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_excalidraw_scene__ = {
        elements: [
          { id: "box", kind: "rectangle", x: 100, y: 100, width: 280, height: 120, angle: 0,
            strokeColor: "#047857", backgroundColor: "#a7f3d0", text: null, fontSize: null, points: [], rounded: true },
          { id: "tb", kind: "text", x: 240, y: 150, width: 200, height: 25, angle: 0,
            strokeColor: "#047857", backgroundColor: "transparent", text: "隐患排查治理流程", fontSize: 18, points: [],
            containerId: "box", textAlign: "center", verticalAlign: "middle" }
        ]
      };
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/bound.excalidraw", "");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByTestId("excalidraw-diagnostics")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-viewer")).not.toContainText(
    "项不支持元素",
  );

  // 主题背景：只读视图宿主声明主题（背景由 initialData 强制为主题两色）。
  const themeOf = () =>
    page.evaluate(() => {
      const host = document.querySelector(
        '[data-testid="excalidraw-readonly-host"]',
      ) as HTMLElement | null;
      return host?.dataset.theme ?? null;
    });
  await page.evaluate(() => document.documentElement.classList.remove("dark"));
  await page.waitForTimeout(200);
  expect(await themeOf()).toBe("light");
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  await page.waitForTimeout(200);
  expect(await themeOf()).toBe("dark");
});

test("excalidraw 官方只读：全幅容器 + 零远程请求", async ({ page }) => {
  const external: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://localhost")) external.push(r.url());
  });

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_excalidraw_scene__ = {
        elements: [
          { id: "rot", kind: "rectangle", x: 100, y: 100, width: 120, height: 60,
            angle: 25, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff",
            text: null, fontSize: null, points: [] },
          { id: "dash", kind: "arrow", x: 100, y: 220, width: 200, height: 0,
            angle: 0, strokeColor: "#1971c2", backgroundColor: "transparent",
            text: null, fontSize: null, strokeStyle: "dashed",
            arrowheadStart: "arrow", arrowheadEnd: "dot",
            points: [[0, 0], [200, 0]] }
        ],
        files: [
          { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA" }
        ]
      };
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/path.excalidraw", "");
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
    return { maxWidth: cs.maxWidth, width: Math.round(r.width) };
  });
  expect(metrics).not.toBeNull();
  expect(metrics!.maxWidth).toBe("none");
  expect(metrics!.width).toBeGreaterThan(0);

  expect(external).toEqual([]);
});

test("excalidraw 支持矩阵：官方引擎渲染，无占位卡 / 无聚合告警", async ({
  page,
}) => {
  const external: string[] = [];
  page.on("request", (r) => {
    if (!r.url().startsWith("http://localhost")) external.push(r.url());
  });

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_excalidraw_scene__ = {
        elements: [
          { id: "r1", kind: "rectangle", x: 100, y: 100, width: 160, height: 80,
            angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff",
            text: null, fontSize: null, points: [] },
          { id: "t1", kind: "text", x: 100, y: 220, width: 200, height: 30,
            angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
            text: "Comic 字体", fontSize: 20, points: [] }
        ],
        diagnostics: [
          { kind: "unsupported-fill", elementId: "r1",
            detail: "元素 r1 的填充纹理「hachure」暂不支持，按纯色渲染" },
          { kind: "unsupported-font", elementId: "t1",
            detail: "元素 t1 的字体「Comic Shanns」暂不支持，按默认字体渲染" }
        ]
      };
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/matrix.excalidraw", "");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  // 官方引擎渲染：不再有占位卡与聚合告警。
  await expect(page.getByTestId("excalidraw-placeholder-card")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-diagnostics")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-viewer")).not.toContainText(
    "项不支持元素",
  );
  await page.screenshot({ path: ".artifacts/2990/official-render.png" });

  expect(external).toEqual([]);
});

test("excalidraw 无诊断页：官方只读画布可见、无占位卡与徽标", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/clean.excalidraw", "");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByTestId("excalidraw-placeholder-card")).toHaveCount(0);
  await expect(page.getByTestId("excalidraw-diagnostics")).toHaveCount(0);
  await page.screenshot({ path: ".artifacts/2990/empty-clean.png" });
});

// 5.1 全链汇验（#2991 / A-8.1）：EXCALIDRAW「打开 → 渲染 → 损坏 → 不可保存」
// 四态 + 渲染期非 localhost 请求数 = 0。
test.describe("5.1 汇验：EXCALIDRAW 四态全链", () => {
  const EXCAL_51_SCENE = `
    window.__biaoyue_excalidraw_scene__ = {
      elements: [
        { id: "rot", kind: "rectangle", x: 100, y: 100, width: 120, height: 60,
          angle: 25, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff",
          text: null, fontSize: null, points: [] },
        { id: "dash", kind: "arrow", x: 100, y: 220, width: 200, height: 0,
          angle: 0, strokeColor: "#1971c2", backgroundColor: "transparent",
          text: null, fontSize: null, strokeStyle: "dashed",
          arrowheadStart: "arrow", arrowheadEnd: "dot",
          points: [[0, 0], [200, 0]] },
        { id: "img", kind: "image", x: 100, y: 300, width: 80, height: 50,
          angle: 0, strokeColor: "#1e1e1e", backgroundColor: "transparent",
          text: null, fontSize: null, imageId: "f1", points: [] },
        { id: "hach", kind: "rectangle", x: 100, y: 400, width: 160, height: 80,
          angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#a5d8ff",
          text: null, fontSize: null, points: [] },
        { id: "gone", kind: "rectangle", x: 400, y: 400, width: 50, height: 50,
          angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#eee",
          text: null, fontSize: null, points: [], isDeleted: true }
      ],
      files: [
        { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA" }
      ],
      diagnostics: [
        { kind: "unsupported-fill", elementId: "hach",
          detail: "元素 hach 的填充纹理「hachure」暂不支持，按纯色渲染" }
      ]
    };
  `;

  test("EXCALIDRAW 四态全链：打开 → 渲染 → 损坏 → 不可保存（#2991）", async ({
    page,
  }) => {
    const external: string[] = [];
    page.on("request", (r) => {
      if (!r.url().startsWith("http://localhost")) external.push(r.url());
    });
    await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
    await page.addInitScript({ content: EXCAL_51_SCENE });
    await page.goto(APP_URL, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

    await openFile(page, "/Users/test/board-51.excalidraw", "");
    const viewer = page.getByTestId("excalidraw-viewer");
    await expect(viewer).toHaveCount(1);
    await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
      timeout: 15000,
    });

    // 官方引擎渲染：无占位卡、无聚合告警。
    await expect(page.getByTestId("excalidraw-placeholder-card")).toHaveCount(0);
    await expect(page.getByTestId("excalidraw-diagnostics")).toHaveCount(0);
    await expect(viewer).not.toContainText("项不支持元素");
    await page.screenshot({ path: ".artifacts/2991/excal-open-render.png" });

    // 损坏样本：可读错误态，无残留。
    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_excalidraw_fail__?: string[];
        }
      ).__biaoyue_excalidraw_fail__ = ["/Users/test/broken-51.excalidraw"];
    });
    await openFile(page, "/Users/test/broken-51.excalidraw", "");
    // keep-alive 累积多个查看器：断言最新一个（末位）为可读错误态。
    await expect(viewer.last()).toContainText("不是有效的 Excalidraw 画布");
    await expect(page.getByTestId("excalidraw-placeholder-card")).toHaveCount(0);
    await expect(page.getByTestId("excalidraw-diagnostics")).toHaveCount(0);
    await page.screenshot({ path: ".artifacts/2991/excal-corrupt.png" });

    // 不可保存：Cmd+S 不写盘。
    await openFile(page, "/Users/test/board-51.excalidraw", "");
    await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
      timeout: 15000,
    });
    await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__saved_files__ = {};
      w.__save_calls__ = [];
    });
    await page.keyboard.press("Meta+s");
    await page.waitForTimeout(400);
    const saved = await page.evaluate(() => {
      const w = window as unknown as Record<string, unknown>;
      return (w.__save_calls__ as unknown[])?.length ?? 0;
    });
    expect(saved).toBe(0);
    await page.screenshot({ path: ".artifacts/2991/excal-nosave.png" });

    expect(external).toEqual([]);
  });
});
