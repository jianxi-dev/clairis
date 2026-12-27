import { test, expect, type Frame, type Locator, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * DRAWIO 官方 viewer 沙箱保真（format-fidelity-a 票 4.2 / #2796）。
 *
 * 四态：打开 → 渲染 → 损坏 → 不可保存。断言计算样式 / 几何 / 文本
 * （QG-4：禁止「元素存在」型断言）。夹具为真实 sample-fidelity.drawio 字节
 * （mock 桥返回 base64）+ read_drawio_pages 页清单。
 *
 * 锚点：A-9.1 远程请求 0、A-9.2 切页画布变化、A-9.3 自研 SVG 存活 0、
 * A-9.4 告警条出现 1 且静默丢弃 0、A-8.1 丢页数 0。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const APP_ORIGIN = new URL(APP_URL).origin;
const ART = path.resolve(process.cwd(), ".artifacts/2796");

mkdirSync(ART, { recursive: true });

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

async function bootWithInit(page: Page, script: string) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content: script });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

async function openDrawio(page: Page, filePath: string) {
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
}

/** 可见性 = 几何盒非零 + 计算样式非隐藏（QG-4）。 */
async function expectVisible(locator: Locator, label: string) {
  const box = await locator.boundingBox();
  expect(box, `${label} 应有几何盒`).not.toBeNull();
  expect(box!.width, `${label} 宽应 > 0`).toBeGreaterThan(0);
  expect(box!.height, `${label} 高应 > 0`).toBeGreaterThan(0);
  const computed = await locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      display: s.display,
      visibility: s.visibility,
      opacity: Number(s.opacity),
      color: s.color,
      backgroundColor: s.backgroundColor,
    };
  });
  expect(computed.display, `${label} display`).not.toBe("none");
  expect(computed.visibility, `${label} visibility`).toBe("visible");
  expect(computed.opacity, `${label} opacity`).toBeGreaterThan(0);
  return computed;
}

/** 等 iframe 内官方 viewer 渲染出目标文本的 SVG。 */
async function frameWithText(page: Page, text: string): Promise<Frame> {
  const frame = page.getByTestId("drawio-frame");
  const frameEl = await frame.elementHandle();
  if (!frameEl) throw new Error("drawio iframe 未挂载");
  const fc = await frameEl.contentFrame();
  if (!fc) throw new Error("drawio iframe 内容不可用");
  await fc.waitForFunction(
    (expected) =>
      (document.querySelector("svg")?.textContent ?? "").includes(expected),
    text,
    { timeout: 15000 },
  );
  return fc;
}

interface ViewportInfo {
  scale: number | null;
  transform: string;
  bodyWidth: number;
  bodyHeight: number;
  content: { x: number; y: number; width: number; height: number } | null;
  svgText: string;
}

/** 读取 iframe 内画布视口（scale 变换 / 内容几何 / 文本）。 */
function readViewport(fc: Frame): Promise<ViewportInfo> {
  return fc.evaluate(() => {
    const svg = document.querySelector("svg");
    if (!svg) {
      return {
        scale: null,
        transform: "",
        bodyWidth: document.body.clientWidth,
        bodyHeight: document.body.clientHeight,
        content: null,
        svgText: "",
      };
    }
    const viewport = Array.from(svg.querySelectorAll("g")).find((g) =>
      (g.getAttribute("transform") ?? "").includes("scale("),
    );
    const transform = viewport?.getAttribute("transform") ?? "";
    const m = /scale\(([\d.]+)\)/.exec(transform);
    // 内容几何盒：只取真实 shape / 边（foreignObject 文本用超大偏移居中，bbox 不可用）。
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const el of Array.from(svg.querySelectorAll("path, rect, ellipse"))) {
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none") continue;
      const r = (el as SVGGraphicsElement).getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      minX = Math.min(minX, r.left);
      minY = Math.min(minY, r.top);
      maxX = Math.max(maxX, r.right);
      maxY = Math.max(maxY, r.bottom);
    }
    const content =
      minX === Infinity
        ? null
        : { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
    return {
      scale: m ? parseFloat(m[1]) : null,
      transform,
      bodyWidth: document.body.clientWidth,
      bodyHeight: document.body.clientHeight,
      content,
      svgText: svg.textContent ?? "",
    };
  });
}

/** 等 iframe 内画布 scale 满足条件。 */
async function waitForScale(
  fc: Frame,
  predicate: "gt" | "lt" | "near",
  target: number,
) {
  await fc.waitForFunction(
    ({ op, value }) => {
      const svg = document.querySelector("svg");
      if (!svg) return false;
      const g = Array.from(svg.querySelectorAll("g")).find((el) =>
        (el.getAttribute("transform") ?? "").includes("scale("),
      );
      const m = /scale\(([\d.]+)\)/.exec(g?.getAttribute("transform") ?? "");
      const scale = m ? parseFloat(m[1]) : null;
      if (scale === null) return false;
      if (op === "gt") return scale > value;
      if (op === "lt") return scale < value;
      return Math.abs(scale - value) < 0.05;
    },
    { op: predicate, value: target },
    { timeout: 5000 },
  );
}

test("打开 → 渲染：官方 viewer 沙箱渲染多页（官方 shape / 样式保真）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");

  // 页清单（两页，含压缩页）。
  const tabs = page.getByTestId("drawio-page-tab");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(0)).toHaveText("Page-1");
  await expect(tabs.nth(1)).toHaveText("Compressed-Page");
  await expectVisible(page.getByTestId("drawio-page-tabs"), "页签条");
  await expectVisible(tabs.nth(0), "Page-1 页签");
  await expectVisible(tabs.nth(1), "Compressed-Page 页签");

  // sandbox iframe（无 allow-same-origin）与几何可见。
  const frame = page.getByTestId("drawio-frame");
  const sandbox = await frame.getAttribute("sandbox");
  expect(sandbox).toBe("allow-scripts");
  expect(sandbox).not.toContain("allow-same-origin");
  await expectVisible(frame, "drawio 画布 iframe");

  // 自研 SVG 渲染路径存活数 = 0（A-9.3）。
  await expect(page.getByTestId("drawio-svg")).toHaveCount(0);
  await expect(page.getByTestId("drawio-node")).toHaveCount(0);
  await expect(page.getByTestId("drawio-edge")).toHaveCount(0);

  // 官方 viewer 在 iframe 内渲染出 SVG（非自研 rect 分支）。
  const fc = await frameWithText(page, "Database");
  const info = await fc.evaluate(() => {
    const svg = document.querySelector("svg")!;
    const shapes = Array.from(svg.querySelectorAll("path, rect, ellipse")).map(
      (el) => {
        const bbox = (el as SVGGraphicsElement).getBBox();
        return {
          tag: el.tagName,
          fill: (el.getAttribute("fill") ?? "").toLowerCase(),
          stroke: (el.getAttribute("stroke") ?? "").toLowerCase(),
          d: el.getAttribute("d") ?? "",
          rx: Number(el.getAttribute("rx") ?? "0"),
          x: bbox.x,
          y: bbox.y,
          width: bbox.width,
          height: bbox.height,
        };
      },
    );
    const labels = Array.from(svg.querySelectorAll("foreignObject")).map(
      (el) => {
        const r = el.getBoundingClientRect();
        return {
          text: (el.textContent ?? "").trim(),
          width: r.width,
          height: r.height,
        };
      },
    );
    const edges = Array.from(svg.querySelectorAll("path"))
      .filter((p) => {
        const fill = (p.getAttribute("fill") ?? "").toLowerCase();
        const stroke = (p.getAttribute("stroke") ?? "").toLowerCase();
        return fill === "none" && stroke === "#000000";
      })
      .map((p) => p.getAttribute("d") ?? "");
    return { svgText: svg.textContent ?? "", shapes, labels, edges };
  });

  // 官方 shape：cylinder3（#dae8fc 曲线 path，80×80）与 document（#fff2cc 曲线 path）。
  const database = info.shapes.find((s) => s.fill === "#dae8fc");
  expect(database, "Database（cylinder3）应按官方样式呈现").toBeTruthy();
  expect(database!.tag).toBe("path");
  expect(database!.d).toContain("C");
  expect(database!.width).toBeCloseTo(80, 0);
  expect(database!.height).toBeCloseTo(80, 0);

  const documentShape = info.shapes.find((s) => s.fill === "#fff2cc");
  expect(documentShape, "Document（document）应按官方样式呈现").toBeTruthy();
  expect(documentShape!.tag).toBe("path");
  expect(documentShape!.d).toContain("Q");
  expect(documentShape!.width).toBeCloseTo(80, 0);

  const start = info.shapes.find((s) => s.fill === "#d5e8d4");
  expect(start, "Start（rounded）应按官方样式呈现").toBeTruthy();
  expect(start!.rx).toBeGreaterThan(0);
  expect(start!.width).toBeCloseTo(120, 0);
  expect(start!.height).toBeCloseTo(60, 0);

  // 拐点正交边：两条黑色边路径，均含显式 waypoint 折点。
  expect(info.edges.length).toBeGreaterThanOrEqual(2);
  expect(info.edges.some((d) => d.includes("L 300 130"))).toBe(true);
  expect(
    info.edges.some((d) => d.includes("L 260 130") && d.includes("L 260 290")),
  ).toBe(true);

  // 顶点 / 父子相对坐标的标签齐全且几何可见。
  for (const label of [
    "Start",
    "Database",
    "Document",
    "Container",
    "Child",
    "Child2",
  ]) {
    expect(info.svgText).toContain(label);
    const node = info.labels.find((l) => l.text === label);
    expect(node, `标签 ${label} 应可渲染`).toBeTruthy();
    expect(node!.width).toBeGreaterThan(0);
    expect(node!.height).toBeGreaterThan(0);
  }

  await page.screenshot({ path: `${ART}/01-drawio-rendered.png` });
});

test("切页 → 画布呈现对应页内容（往返可恢复，A-9.2）", async ({ page }) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");

  const fc = await frameWithText(page, "Start");
  const page1 = await readViewport(fc);
  expect(page1.svgText).toContain("Start");
  expect(page1.svgText).toContain("Database");
  expect(page1.svgText).toContain("Container");
  expect(page1.svgText).not.toContain("Alpha");

  const tab0 = page.getByTestId("drawio-page-tab").nth(0);
  const tab1 = page.getByTestId("drawio-page-tab").nth(1);
  const inactiveStyle = await tab1.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      fontWeight: s.fontWeight,
      borderColor: s.borderColor,
      backgroundColor: s.backgroundColor,
    };
  });

  // 切到第二页（Compressed-Page：Alpha / Beta / Gamma）。
  await tab1.click();
  await fc.waitForFunction(
    () =>
      (document.querySelector("svg")?.textContent ?? "").includes("Alpha"),
    undefined,
    { timeout: 15000 },
  );
  const page2 = await readViewport(fc);
  expect(page2.svgText).toContain("Alpha");
  expect(page2.svgText).toContain("Beta");
  expect(page2.svgText).toContain("Gamma");
  expect(page2.svgText).not.toContain("Start");
  // 第二页官方 shape 样式（ellipse / cylinder3 / document）与第一页不同。
  const page2Fills = await fc.evaluate(() =>
    Array.from(document.querySelectorAll("svg [fill]")).map((el) =>
      (el.getAttribute("fill") ?? "").toLowerCase(),
    ),
  );
  expect(page2Fills).toContain("#f8cecc");
  expect(page2Fills).toContain("#b1ddf0");
  expect(page2Fills).toContain("#ffe6cc");
  expect(page2Fills).not.toContain("#d5e8d4");

  // 激活页签的计算样式变化（非「元素存在」型断言）。
  const activeStyle = await tab1.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      fontWeight: s.fontWeight,
      borderColor: s.borderColor,
      backgroundColor: s.backgroundColor,
    };
  });
  expect(activeStyle.fontWeight).toBe("600");
  expect(inactiveStyle.fontWeight).not.toBe("600");
  expect(activeStyle.borderColor).not.toBe(inactiveStyle.borderColor);
  const inactiveAfter = await tab0.evaluate((el) => {
    const s = getComputedStyle(el);
    return { fontWeight: s.fontWeight, borderColor: s.borderColor };
  });
  expect(inactiveAfter.fontWeight).toBe(inactiveStyle.fontWeight);
  expect(inactiveAfter.borderColor).toBe(inactiveStyle.borderColor);
  expect(await tab1.getAttribute("aria-selected")).toBe("true");
  expect(await tab0.getAttribute("aria-selected")).toBe("false");

  // 切回第一页（往返可恢复）。
  await tab0.click();
  await fc.waitForFunction(
    () =>
      (document.querySelector("svg")?.textContent ?? "").includes("Start"),
    undefined,
    { timeout: 15000 },
  );
  const back = await readViewport(fc);
  expect(back.svgText).toContain("Start");
  expect(back.svgText).not.toContain("Alpha");

  await page.screenshot({ path: `${ART}/02-drawio-page-switch.png` });
});

test("适应画布 / 缩放：画布几何变化与 fit 计算（A-9.2 画布操作）", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");

  const fc = await frameWithText(page, "Database");
  const initial = await readViewport(fc);
  expect(initial.scale).not.toBeNull();
  expect(initial.scale!).toBeGreaterThan(0);
  // 初始 fit：内容几何盒落在 iframe 视口内（宽度 / 高度不溢出）。
  expect(initial.content).not.toBeNull();
  expect(initial.content!.x).toBeGreaterThanOrEqual(-1);
  expect(initial.content!.y).toBeGreaterThanOrEqual(-1);
  expect(initial.content!.width).toBeLessThanOrEqual(initial.bodyWidth + 1);
  expect(initial.content!.height).toBeLessThanOrEqual(initial.bodyHeight + 1);

  // 放大：scale 增大。
  await page.getByTestId("drawio-zoom-in").click();
  await waitForScale(fc, "gt", initial.scale!);
  const zoomedIn = await readViewport(fc);
  expect(zoomedIn.scale!).toBeGreaterThan(initial.scale!);

  // 缩小：scale 回落。
  await page.getByTestId("drawio-zoom-out").click();
  await waitForScale(fc, "lt", zoomedIn.scale!);
  const zoomedOut = await readViewport(fc);
  expect(zoomedOut.scale!).toBeLessThan(zoomedIn.scale!);

  // 重置：scale 回到 1（实际大小）。
  await page.getByTestId("drawio-reset").click();
  await waitForScale(fc, "near", 1);
  const reset = await readViewport(fc);
  expect(reset.scale!).toBeCloseTo(1, 1);

  // 适应画布：scale 回到初始 fit 值且内容仍在视口内。
  await page.getByTestId("drawio-fit").click();
  await waitForScale(fc, "near", initial.scale!);
  const fitted = await readViewport(fc);
  expect(fitted.scale!).toBeCloseTo(initial.scale!, 1);
  expect(fitted.content!.width).toBeLessThanOrEqual(fitted.bodyWidth + 1);
  expect(fitted.content!.height).toBeLessThanOrEqual(fitted.bodyHeight + 1);

  await page.screenshot({ path: `${ART}/03-drawio-zoom.png` });
});

test("渲染期间远程请求数 = 0（A-9.1 离线渲染）", async ({ page }) => {
  const remoteRequests: string[] = [];
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (/^https?:\/\//.test(url) && !url.startsWith(APP_ORIGIN)) {
      remoteRequests.push(url);
      void route.abort();
      return;
    }
    void route.continue();
  });
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");

  const fc = await frameWithText(page, "Database");
  // 同时走一遍压缩页 + 缩放 / 适应画布，确认全流程零远程请求。
  await page.getByTestId("drawio-page-tab").nth(1).click();
  await fc.waitForFunction(
    () =>
      (document.querySelector("svg")?.textContent ?? "").includes("Alpha"),
    undefined,
    { timeout: 15000 },
  );
  await page.getByTestId("drawio-zoom-in").click();
  await page.getByTestId("drawio-fit").click();

  expect(remoteRequests).toEqual([]);
});

test("不支持 stencil 显式告警条出现（A-9.4 静默丢弃 = 0）", async ({
  page,
}) => {
  const filePath = "/Users/test/stencil.drawio";
  const rawXml =
    "<mxfile><diagram id=\"p1\" name=\"Stencil-Page\">" +
    "&lt;mxGraphModel&gt;&lt;root&gt;&lt;mxCell id=\"0\"/&gt;&lt;mxCell id=\"1\" parent=\"0\"/&gt;" +
    "&lt;mxCell id=\"2\" value=\"Task\" style=\"shape=mxgraph.bpmn.task;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;\" vertex=\"1\" parent=\"1\"&gt;" +
    "&lt;mxGeometry x=\"100\" y=\"100\" width=\"120\" height=\"60\" as=\"geometry\"/&gt;&lt;/mxCell&gt;" +
    "&lt;/root&gt;&lt;/mxGraphModel&gt;</diagram></mxfile>";
  const rawB64 = Buffer.from(rawXml, "utf8").toString("base64");
  const pages = {
    pages: [
      {
        pageId: "p1",
        name: "Stencil-Page",
        nodes: [
          { id: "2", label: "Task", x: 100, y: 100, width: 120, height: 60 },
        ],
        edges: [],
        decodeFailed: false,
      },
    ],
    warnings: [],
  };
  const init = `window.__biaoyue_drawio_pages__ = ${JSON.stringify(pages)};
window.__biaoyue_drawio_raw__ = ${JSON.stringify({ [filePath]: rawB64 })};`;
  await bootWithInit(page, init);
  await openDrawio(page, filePath);

  // 告警条出现 = 1（不静默丢弃），可见且带危险色语义。
  const bar = page.getByTestId("drawio-warning-bar");
  await expect(bar).toHaveCount(1);
  await expect(bar).toContainText("不支持的自定义 stencil");
  await expect(bar).toContainText("共 1 条");
  const style = await expectVisible(bar, "stencil 告警条");
  expect(style.color).not.toBe("rgba(0, 0, 0, 0)");
  expect(style.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");

  // 页内容不被静默丢弃：不支持 shape 的单元格仍以官方渲染器呈现标签。
  const fc = await frameWithText(page, "Task");
  const viewport = await readViewport(fc);
  expect(viewport.svgText).toContain("Task");
  await expectVisible(page.getByTestId("drawio-frame"), "stencil 页画布");

  await page.screenshot({ path: `${ART}/04-drawio-warning.png` });
});

test("损坏 drawio：可读错误态（不崩、不显示二进制、无画布残留）", async ({
  page,
}) => {
  await bootWithInit(
    page,
    `window.__biaoyue_drawio_fail__ = ["/Users/test/broken.drawio"];`,
  );
  await openDrawio(page, "/Users/test/broken.drawio");

  const viewer = page.getByTestId("drawio-viewer");
  await expectVisible(viewer, "drawio 错误态容器");
  const errorBox = page.getByTestId("drawio-error");
  await expect(errorBox).toContainText("不是有效的 Draw.io 图");
  const style = await expectVisible(errorBox, "drawio 错误文案");
  expect(style.color).not.toBe("rgba(0, 0, 0, 0)");
  // 空态：无画布残留 / 无内容容器。
  await expect(page.getByTestId("drawio-frame")).toHaveCount(0);
  await expect(page.getByTestId("drawio-viewer-content")).toHaveCount(0);
  await expect(page.getByTestId("drawio-viewer").locator("svg")).toHaveCount(0);
  // 不显示二进制 / 原始 XML 内容。
  const text = (await viewer.innerText()) ?? "";
  expect(text).not.toContain("<mxGraphModel");
  expect(text).not.toContain("PD94bWwg");
  // 只读：CM6 隐藏（计算样式）。
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
});

test("drawio 页签不可保存（Cmd+S 0 次、文件字节不变）", async ({ page }) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await frameWithText(page, "Database");

  const before = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    const bytes = w.FIDELITY_DRAWIO_BASE64 as string;
    w.__saved_files__ = {};
    w.__save_calls__ = [];
    return bytes;
  });

  await page.keyboard.press("Meta+s");
  await page.waitForTimeout(400);

  const after = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    const saved = (w.__saved_files__ ?? {}) as Record<string, string>;
    const calls = (w.__save_calls__ ?? []) as unknown[];
    return {
      callCount: calls.length,
      savedKeys: Object.keys(saved),
      bytes: w.FIDELITY_DRAWIO_BASE64 as string,
    };
  });
  expect(after.callCount).toBe(0);
  expect(after.savedKeys).not.toContain("/Users/test/sample-fidelity.drawio");
  expect(after.bytes).toBe(before);
});

test("只读：无 contenteditable / 无编辑入口 / 无 CM6 内容", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await frameWithText(page, "Database");

  await expectVisible(page.getByTestId("drawio-viewer-content"), "viewer 内容区");
  const sandbox = await page
    .getByTestId("drawio-frame")
    .getAttribute("sandbox");
  expect(sandbox).toBe("allow-scripts");
  expect(sandbox).not.toContain("allow-same-origin");
  expect(sandbox).not.toContain("allow-forms");
  expect(sandbox).not.toContain("allow-popups");
  expect(sandbox).not.toContain("allow-top-navigation");

  const dom = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="drawio-viewer-content"]',
    ) as HTMLElement;
    const mode = document.querySelector('[data-testid="pane-mode"]');
    return {
      contenteditable: root.querySelectorAll("[contenteditable]").length,
      textareas: root.querySelectorAll("textarea").length,
      cmInViewer: root.querySelectorAll(".cm-editor").length,
      editable: root.querySelectorAll("[data-testid='drawio-edit'], [aria-label='编辑']").length,
      paneMode: mode ? 1 : 0,
    };
  });
  expect(dom.contenteditable).toBe(0);
  expect(dom.textareas).toBe(0);
  expect(dom.cmInViewer).toBe(0);
  expect(dom.editable).toBe(0);
  expect(dom.paneMode).toBe(0);
});

test("drawio 只读预览全幅：内容容器 max-width 为 none 且宽度等于窗格内容宽度", async ({
  page,
}) => {
  await boot(page);
  await openDrawio(page, "/Users/test/sample-fidelity.drawio");
  await frameWithText(page, "Database");

  const metrics = await page.evaluate(() => {
    const scope = document.querySelector(
      '[data-testid="drawio-viewer-content"]',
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
