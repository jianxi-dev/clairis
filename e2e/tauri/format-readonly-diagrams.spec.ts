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

  // ── 缩放不裁切（R-7 / A-7.1）：放大后按放大尺寸撑开布局，外层滚动容器
  // 能滚到缩放后内容的底部，底部元素不被容器 overflow 截断。
  await page.getByTestId("viewer-zoom-value").click(); // reset 回 100%
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("100%");

  // 竖长画布（底部元素在 1600 处）：放大后才需要滚动，才能验证「底部可达」。
  await page.addInitScript({
    content: `
      window.__biaoyue_excalidraw_scene__ = {
        elements: [
          { id: "top", kind: "text", x: 100, y: 100, width: 200, height: 30, angle: 0,
            strokeColor: "#111111", backgroundColor: "transparent", text: "顶部", fontSize: 20, points: [] },
          { id: "bottom", kind: "rectangle", x: 100, y: 1600, width: 300, height: 60, angle: 0,
            strokeColor: "#111111", backgroundColor: "#dddddd", text: null, fontSize: null, points: [] }
        ]
      };
    `,
  });
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/tall.excalidraw", "");
  const tallSvg = page.getByTestId("excalidraw-svg");
  await expect(tallSvg).toHaveCount(1);
  const tallBottom = tallSvg.locator("rect").first();
  await expect
    .poll(async () => (await tallBottom.boundingBox())!.height)
    .toBeGreaterThan(10);

  const viewport = page.getByTestId("excalidraw-viewport");
  const canvas = page.locator(".excalidraw-canvas");
  const scrollMetrics = async () =>
    page.evaluate(() => {
      const host = document.querySelector(
        '[data-testid="excalidraw-viewport"]',
      ) as HTMLElement;
      const list: HTMLElement[] = [];
      let el: HTMLElement | null = host;
      while (el && el !== document.body) {
        const oy = getComputedStyle(el).overflowY;
        if (/(auto|scroll)/.test(oy)) list.push(el);
        el = el.parentElement;
      }
      return list.map((e) => {
        const r = e.getBoundingClientRect();
        return {
          cls: e.className,
          scrollHeight: e.scrollHeight,
          clientHeight: e.clientHeight,
          scrollTop: e.scrollTop,
          top: r.top,
          bottom: r.bottom,
        };
      });
    });
  const matrix = () =>
    canvas.evaluate((el) => {
      const t = getComputedStyle(el).transform;
      const m = !t || t === "none" ? new DOMMatrix() : new DOMMatrix(t);
      return { a: m.a, e: m.e, f: m.f };
    });

  // 100% 基线：svg 撑满容器宽度、高度受 70vh 上限约束，视口不塌陷、无多余滚动。
  const viewport100 = (await viewport.boundingBox())!;
  const svg100 = (await tallSvg.boundingBox())!;
  expect(svg100.width).toBeGreaterThan(viewport100.width - 2);
  expect(svg100.height).toBeGreaterThan(100);
  const winH = await page.evaluate(() => window.innerHeight);
  expect(svg100.height).toBeLessThanOrEqual(winH * 0.7 + 1);
  expect(Math.abs(viewport100.height - svg100.height)).toBeLessThanOrEqual(1);
  const beforeZoom = await scrollMetrics();
  expect(beforeZoom.every((s) => s.scrollHeight <= s.clientHeight + 1)).toBe(
    true,
  );

  // 放大到 133%：滚动内容按缩放后尺寸撑开。
  await page.evaluate(() => {
    for (let i = 0; i < 3; i += 1) {
      window.dispatchEvent(new CustomEvent("preview-scale", { detail: 1 }));
    }
  });
  const zoom = 1.1 ** 3; // 1.331
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("133%");
  await expect.poll(stageScale).toBeCloseTo(zoom, 2);
  const scaledHeight = svg100.height * zoom;
  const afterZoom = await scrollMetrics();
  const scroller = afterZoom.find((s) => s.scrollHeight > s.clientHeight + 1);
  expect(scroller).toBeDefined();
  expect(scroller!.scrollHeight).toBeGreaterThanOrEqual(
    Math.ceil(scaledHeight) - 1,
  );

  await page.evaluate(() => {
    const host = document.querySelector(
      '[data-testid="excalidraw-viewport"]',
    ) as HTMLElement;
    let el: HTMLElement | null = host;
    while (el && el !== document.body) {
      if (/(auto|scroll)/.test(getComputedStyle(el).overflowY)) {
        el.scrollTop = el.scrollHeight;
      }
      el = el.parentElement;
    }
  });
  await page.waitForTimeout(150);

  const afterScroll = await scrollMetrics();
  const bottomScroller = afterScroll.find(
    (s) => s.scrollHeight > s.clientHeight + 1,
  )!;
  expect(bottomScroller.scrollTop).toBeGreaterThan(0);
  const reached = (await tallBottom.boundingBox())!;
  expect(reached.y).toBeGreaterThan(bottomScroller.top - 1);
  expect(reached.y + reached.height).toBeLessThan(bottomScroller.bottom + 1);
  expect(reached.y + reached.height).toBeLessThan(winH + 1);

  // ── 拖拽平移与 reset（A-7.2）────────────────────────────────
  const box = (await viewport.boundingBox())!;
  const beforeDrag = await matrix();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(viewport).toHaveAttribute("data-dragging", "true");
  await page.mouse.move(
    box.x + box.width / 2 + 48,
    box.y + box.height / 2 + 24,
  );
  await page.mouse.up();
  await expect(viewport).toHaveAttribute("data-dragging", "false");
  const afterDrag = await matrix();
  expect(afterDrag.a).toBeCloseTo(beforeDrag.a, 2);
  expect(afterDrag.e - beforeDrag.e).toBeGreaterThan(20);
  expect(afterDrag.f - beforeDrag.f).toBeGreaterThan(10);

  // reset：回到 100%、平移归零，且 100% 下不残留缩放态滚动。
  await page.getByTestId("viewer-zoom-value").click();
  await expect(page.getByTestId("viewer-zoom-value")).toHaveText("100%");
  await expect(viewport).toHaveAttribute("data-zoomed", "false");
  await expect.poll(async () => (await matrix()).a).toBeCloseTo(1, 3);
  const resetMatrix = await matrix();
  expect(Math.abs(resetMatrix.e)).toBeLessThan(0.5);
  expect(Math.abs(resetMatrix.f)).toBeLessThan(0.5);
  const svgAfterReset = (await tallSvg.boundingBox())!;
  const viewportAfterReset = (await viewport.boundingBox())!;
  expect(svgAfterReset.width).toBeGreaterThan(viewportAfterReset.width - 2);
  const afterReset = await scrollMetrics();
  expect(afterReset.every((s) => s.scrollHeight <= s.clientHeight + 1)).toBe(
    true,
  );
});

test("excalidraw 选定路径渲染：旋转 / 虚线箭头 / 图片 / isDeleted 过滤 + 零远程请求", async ({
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
          { id: "gone", kind: "rectangle", x: 400, y: 400, width: 50, height: 50,
            angle: 0, strokeColor: "#1e1e1e", backgroundColor: "#eee",
            text: null, fontSize: null, points: [], isDeleted: true }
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
  const svg = page.getByTestId("excalidraw-svg");
  await expect(svg).toHaveCount(1);

  const rotated = svg.locator('[data-kind="rectangle"]').first();
  await expect(rotated).toHaveAttribute("transform", /rotate\(25/);

  const arrow = svg.locator("polyline[data-kind='arrow']");
  await expect(arrow).toHaveCount(1);
  await expect(arrow).toHaveAttribute("stroke-dasharray", "12 8");
  const markerStart = await arrow.getAttribute("marker-start");
  const markerEnd = await arrow.getAttribute("marker-end");
  expect(markerStart).toMatch(/^url\(#/);
  expect(markerEnd).toMatch(/^url\(#/);
  expect(markerStart).not.toBe(markerEnd);

  const image = svg.locator("image");
  await expect(image).toHaveCount(1);
  expect((await image.getAttribute("href"))?.startsWith("data:image/")).toBe(
    true,
  );

  await expect(svg.locator('[data-kind="rectangle"]')).toHaveCount(1);
  expect(await svg.locator("[data-kind]").count()).toBe(3);

  expect(external).toEqual([]);
});
