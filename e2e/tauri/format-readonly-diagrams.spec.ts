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

test("打开 .excalidraw 路由到只读 SVG 画布（矩形 / 椭圆 / 文本 / 箭头可见，不进 CM6）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/board.excalidraw", "");

  const viewer = page.getByTestId("excalidraw-viewer");
  await expect(viewer).toHaveCount(1);
  const svg = page.getByTestId("excalidraw-svg");
  await expect(svg).toHaveCount(1);
  await expect(svg).toContainText("你好，标月");
  // 静态只读：无 contenteditable / 输入控件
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

test("excalidraw 绑定文字在容器内居中 + 深色主题配色滤镜 + 缩放", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_excalidraw_scene__ = {
        elements: [
          { id: "box", kind: "rectangle", x: 580, y: 340, width: 280, height: 50, angle: 0,
            strokeColor: "#047857", backgroundColor: "#a7f3d0", text: null, fontSize: null, points: [], rounded: true },
          { id: "tb", kind: "text", x: 720, y: 355, width: 200, height: 25, angle: 0,
            strokeColor: "#047857", backgroundColor: "transparent", text: "隐患排查治理流程", fontSize: 18, points: [],
            containerId: "box", textAlign: "center", verticalAlign: "middle" }
        ]
      };
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openFile(page, "/Users/test/bound.excalidraw", "");
  const svg = page.getByTestId("excalidraw-svg");
  await expect(svg).toHaveCount(1);
  const text = svg.locator("text");
  await expect(text).toHaveText("隐患排查治理流程");
  expect(await text.getAttribute("x")).toBe("720");
  expect(await text.getAttribute("y")).toBe("365");
  expect(await text.getAttribute("text-anchor")).toBe("middle");
  const rect = svg.locator("rect");
  expect(parseFloat((await rect.getAttribute("rx")) ?? "0")).toBeGreaterThan(0);

  // 深色主题：SVG 应用 Excalidraw 式反色滤镜。
  await page.evaluate(() => document.documentElement.classList.add("dark"));
  const filter = await svg.evaluate((el) => getComputedStyle(el).filter);
  expect(filter).toContain("invert(0.93)");
  await page.evaluate(() => document.documentElement.classList.remove("dark"));

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
  });
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("110%");
  const stageScale = () =>
    page.locator(".excalidraw-canvas").evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return m.a;
    });
  await expect.poll(stageScale).toBeCloseTo(1.1, 2);

  // 先缩成整页可见，再放大：缩放需继续增长（不能捏合到整页后卡死）。
  await page.evaluate(() => {
    for (let i = 0; i < 4; i += 1) {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: -1 }));
    }
  });
  await expect.poll(stageScale).toBeLessThan(1);
  const fitted = await stageScale();
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
  });
  await expect.poll(stageScale).toBeGreaterThan(fitted);

  // 拖动平移：viewport 指针拖动改变 stage 的 translate。
  const viewport = page.getByTestId("excalidraw-viewport");
  const box = await viewport.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    const before = await page
      .locator(".excalidraw-canvas")
      .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).e);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + 48,
      box.y + box.height / 2 + 24,
    );
    await page.mouse.up();
    const after = await page
      .locator(".excalidraw-canvas")
      .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).e);
    expect(after - before).toBeGreaterThan(20);
  }
});
