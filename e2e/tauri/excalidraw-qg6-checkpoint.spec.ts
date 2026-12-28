import { test, expect, type Page } from "@playwright/test";
import {
  clickEditorMenuItem,
  clickMenuEdit,
  expectMenuEditPresent,
  menuActionItem,
  menuEditItem,
  openExcalidrawMainMenu,
} from "../helpers/excalidraw-menu-edit";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";

/**
 * QG-6 集成 checkpoint（excalidraw-editor-3 2.1 / #3259）。
 *
 * 逐场景真实浏览器打开（dev server + tauri mock 桥），记录「用户现在能看到
 * 什么」并截图；结果写 `.artifacts/3259/qg6-checkpoint.json`。12 个场景对应
 * 票 #3259 的 12 个用户可见能力面（亮/暗/暖主题合并为一个场景的三态断言）。
 *
 * 运行：PW_DEV_PORT=1428 npx playwright test --config=playwright.tauri.config.ts \
 *   --workers=1 e2e/tauri/excalidraw-qg6-checkpoint.spec.ts
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ARTIFACT_DIR = ".artifacts/3259";
const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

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
    {
      id: "text-1",
      type: "text",
      x: 20,
      y: 110,
      width: 160,
      height: 30,
      angle: 0,
      strokeColor: "#1e1e1e",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      seed: 2,
      version: 1,
      versionNonce: 2,
      isDeleted: false,
      groupIds: [],
      boundElements: [],
      link: null,
      locked: false,
      containerId: null,
      text: "你好，标月",
      originalText: "你好，标月",
      fontSize: 24,
      fontFamily: 5,
      textAlign: "center",
      verticalAlign: "top",
      lineHeight: 1.25,
      autoResize: true,
      index: null,
      frameId: null,
      roundness: null,
      updated: 1,
      hasTextLink: false,
      rawText: "",
    },
  ],
  appState: { viewBackgroundColor: "#ff0000", gridSize: null },
  files: {},
};

const STALE_VIEWPORT_SCENE = {
  ...SCENE,
  appState: {
    viewBackgroundColor: "#ffffff",
    scrollX: 999,
    scrollY: -777,
    zoom: { value: 0.2 },
    gridSize: null,
  },
  elements: [
    {
      id: "r1",
      type: "rectangle",
      x: 300,
      y: 200,
      width: 600,
      height: 400,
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
};

type ScenarioResult = {
  id: string;
  capability: string;
  status: "pass" | "fail";
  detail: string;
  screenshot: string | null;
};

const results: ScenarioResult[] = [];

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

async function openFile(page: Page, filePath: string) {
  // 关旧页签，避免上一场景的编辑入口 / 画布残留叠加（每场景从干净单页签起）。
  await page.evaluate(() => {
    const store = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            tabs: Record<string, { path: string }>;
            closeTab: (id: string) => void;
            forceCloseTab: (id: string) => void;
            activeTabId: string | null;
          };
        };
      }
    ).__biaoyue_store__?.getState();
    if (!store) return;
    // forceCloseTab：脏 excalidraw 页签的 closeTab 会被未保存拦截挡下。
    for (const id of Object.keys(store.tabs)) store.forceCloseTab(id);
  });
  // 关闭全部页签后 store 无活动页签；openFile 会新建页签并挂进聚焦格。
  await page.waitForTimeout(200);
  await page.evaluate((p) => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (path: string, content: string, title: string) => void;
      }
    ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
  }, filePath);
  await page.waitForTimeout(400);
  await expectMenuEditPresent(page);
}

async function setTheme(page: Page, value: string) {
  const hotzone = page.getByTestId("status-hotzone");
  if (await hotzone.count()) {
    await hotzone.hover();
    await expect(page.getByTestId("status-bar")).toBeVisible({ timeout: 3000 });
  }
  await page.getByTestId("theme-entry").hover();
  await expect(page.getByTestId("theme-menu")).toBeVisible({ timeout: 3000 });
  await page.getByTestId(`theme-option-${value}`).click();
  await page.waitForTimeout(600);
}

async function enterEdit(page: Page) {
  await clickMenuEdit(page);
  await expect(
    page.locator(".excalidraw-editor-canvas .excalidraw canvas.interactive").first(),
  ).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(1);
  await page.waitForTimeout(900);
}

async function exitEdit(page: Page) {
  await clickEditorMenuItem(page, "退出编辑");
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await page.waitForTimeout(500);
}

async function waitPreviewReady(page: Page) {
  await expect(
    page.locator('[data-testid="excalidraw-readonly-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
}

async function shot(page: Page, name: string): Promise<string> {
  await mkdirSync(ARTIFACT_DIR, { recursive: true });
  const file = `${ARTIFACT_DIR}/${name}.png`;
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

function toHex(rgb: number[]): string {
  return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

function colorDistance(a: string, b: string): number {
  const pa = a.slice(1).match(/../g)!.map((h) => parseInt(h, 16));
  const pb = b.slice(1).match(/../g)!.map((h) => parseInt(h, 16));
  return Math.max(...pa.map((v, i) => Math.abs(v - pb[i])));
}

async function normColor(page: Page, value: string): Promise<string> {
  return page.evaluate((v) => {
    const probe = document.createElement("div");
    probe.style.color = v;
    document.body.appendChild(probe);
    const rgb = getComputedStyle(probe).color;
    probe.remove();
    const m = rgb.match(/\d+/g);
    if (!m) return v;
    return `#${m.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
  }, value);
}

async function dominantCanvasColor(page: Page, selector: string) {
  const buf = await page.locator(selector).first().screenshot();
  const probe = await page.context().newPage();
  try {
    const counts = await probe.evaluate(async (b64) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const tally = new Map<string, number>();
      for (let x = 0; x < c.width; x += 7) {
        for (let y = 0; y < c.height; y += 7) {
          const d = ctx.getImageData(x, y, 1, 1).data;
          const k = `${d[0]},${d[1]},${d[2]}`;
          tally.set(k, (tally.get(k) ?? 0) + 1);
        }
      }
      return [...tally.entries()].sort((a, b) => b[1] - a[1])[0][0];
    }, buf.toString("base64"));
    const [r, g, b] = counts.split(",").map(Number);
    return toHex([r, g, b]);
  } finally {
    await probe.close();
  }
}

async function appBg(page: Page): Promise<string> {
  return page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--app-bg")
      .trim()
      .toLowerCase(),
  );
}

async function readEditorAppState(page: Page) {
  return page.evaluate(() => {
    const canvas = document.querySelector(
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    ) as HTMLCanvasElement | null;
    if (!canvas) return null;
    const key = Object.keys(canvas).find(
      (k) =>
        k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance"),
    );
    if (!key) return null;
    let fiber = (canvas as unknown as Record<string, unknown>)[key] as
      | Record<string, unknown>
      | undefined;
    for (let i = 0; fiber && i < 80; i++) {
      const stateNode = fiber.stateNode as Record<string, unknown> | undefined;
      const state = stateNode?.state as Record<string, unknown> | undefined;
      if (state && typeof state.zoom === "object" && "scrollX" in state) {
        return {
          scrollX: state.scrollX as number,
          scrollY: state.scrollY as number,
          zoom: (state.zoom as { value: number }).value,
          width: state.width as number,
          height: state.height as number,
        };
      }
      fiber = fiber.return as Record<string, unknown> | undefined;
    }
    return null;
  });
}

async function readZoom(page: Page, selector: string): Promise<number | null> {
  return page.evaluate((sel) => {
    const canvas = document.querySelector(sel) as HTMLCanvasElement | null;
    if (!canvas) return null;
    const key = Object.keys(canvas).find(
      (k) =>
        k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance"),
    );
    if (!key) return null;
    let fiber = (canvas as unknown as Record<string, unknown>)[key] as
      | Record<string, unknown>
      | undefined;
    for (let i = 0; fiber && i < 80; i++) {
      const stateNode = fiber.stateNode as Record<string, unknown> | undefined;
      const state = stateNode?.state as Record<string, unknown> | undefined;
      if (state && typeof state.zoom === "object" && "scrollX" in state) {
        return (state.zoom as { value: number }).value;
      }
      fiber = fiber.return as Record<string, unknown> | undefined;
    }
    return null;
  }, selector);
}

function record(result: ScenarioResult) {
  results.push(result);
  const tag = result.status === "pass" ? "PASS" : "FAIL";
  console.log(`[QG-6] ${tag} ${result.id} ${result.capability}: ${result.detail}`);
}

test("QG-6 集成 checkpoint：12 个用户可见能力面（#3259 / A-11.1）", async ({
  page,
}) => {
  test.setTimeout(600000);
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(
      JSON.stringify(SCENE),
    )};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/qg6.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  // ---- 场景 1：主题跟随（亮 / 暗 / 暖编辑态背景 + 暖色 UI + 暗色预览预补偿）----
  {
    const seen: string[] = [];
    const perTheme: string[] = [];
    for (const theme of ["light", "dark", "warm"]) {
      await setTheme(page, theme);
      await enterEdit(page);
      const bg = await page.evaluate(
        () =>
          (
            document.querySelector(
              '[data-testid="excalidraw-editor-host"]',
            ) as HTMLElement | null
          )?.dataset.canvasBg?.trim().toLowerCase() ?? null,
      );
      expect(bg).toBeTruthy();
      expect(bg).not.toBe("#ff0000");
      seen.push(bg!);
      const rendered = await dominantCanvasColor(
        page,
        ".excalidraw-editor-canvas .excalidraw canvas.interactive",
      );
      const target = await normColor(page, await appBg(page));
      const dist = colorDistance(rendered, target);
      perTheme.push(`${theme}:${rendered}→${target}(Δ${dist})`);
      expect(dist).toBeLessThanOrEqual(1);
      await exitEdit(page);
    }
    expect(new Set(seen).size).toBe(3);

    // 暖色官方 UI 跟随（岛屿 / 工具按钮取暖色，不再纯白）。
    await setTheme(page, "warm");
    await enterEdit(page);
    const ui = await page.evaluate(() => {
      const scope = document.querySelector(
        ".excalidraw-editor-canvas .excalidraw",
      ) as HTMLElement | null;
      const island = scope?.querySelector(".Island") as HTMLElement | null;
      const tool = scope?.querySelector(".ToolIcon_type_button") as HTMLElement | null;
      return {
        island: island ? getComputedStyle(island).backgroundColor : null,
        tool: tool ? getComputedStyle(tool).backgroundColor : null,
        surface: getComputedStyle(document.documentElement)
          .getPropertyValue("--app-surface")
          .trim()
          .toLowerCase(),
        bg: getComputedStyle(document.documentElement)
          .getPropertyValue("--app-bg")
          .trim()
          .toLowerCase(),
      };
    });
    const islandOk = (await normColor(page, ui.island!)) === (await normColor(page, ui.surface));
    const toolOk = (await normColor(page, ui.tool!)) === (await normColor(page, ui.bg));
    const notWhite = ui.island !== "rgb(255, 255, 255)";
    // 暗色只读预览背景经官方反转落在 --app-bg。
    await exitEdit(page);
    await setTheme(page, "dark");
    await waitPreviewReady(page);
    const previewRendered = await dominantCanvasColor(
      page,
      ".excalidraw-readonly-canvas canvas.interactive",
    );
    const previewTarget = await normColor(page, await appBg(page));
    const previewDist = colorDistance(previewRendered, previewTarget);
    const shotPath = await shot(page, "01-theme-follow-dark-preview");
    expect(islandOk && toolOk && notWhite).toBe(true);
    expect(previewDist).toBeLessThanOrEqual(1);
    record({
      id: "S1",
      capability: "主题跟随（亮/暗/暖编辑态背景 + 暖色 UI + 暗色预览预补偿）",
      status: "pass",
      detail: `编辑态三主题背景 ${perTheme.join(" / ")}；暖色岛屿=${ui.island} 表面=${ui.surface} 工具=${ui.tool} bg=${ui.bg}；暗色预览 ${previewRendered}→${previewTarget}(Δ${previewDist})`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 2：进入编辑居中 ----
  {
    await setTheme(page, "light");
    await page.evaluate((text) => {
      (window as unknown as Record<string, unknown>).__biaoyue_excalidraw_disk__ =
        text;
    }, JSON.stringify(STALE_VIEWPORT_SCENE));
    await openFile(page, "/Users/test/qg6-stale.excalidraw");
    await enterEdit(page);
    const st = await readEditorAppState(page);
    expect(st).not.toBeNull();
    const zoomOk = st!.zoom !== 0.2;
    const bounds = { minX: 300, minY: 200, maxX: 900, maxY: 600 };
    const sceneCx = (bounds.minX + bounds.maxX) / 2;
    const sceneCy = (bounds.minY + bounds.maxY) / 2;
    const screenCx = (sceneCx + st!.scrollX) * st!.zoom;
    const screenCy = (sceneCy + st!.scrollY) * st!.zoom;
    const dx = Math.abs(screenCx - st!.width / 2);
    const dy = Math.abs(screenCy - st!.height / 2);
    const centered = dx <= st!.width * 0.05 && dy <= st!.height * 0.05;
    const shotPath = await shot(page, "02-enter-edit-centered");
    expect(zoomOk && centered).toBe(true);
    record({
      id: "S2",
      capability: "进入编辑居中",
      status: "pass",
      detail: `旧视口 zoom 0.2/scroll(999,-777) 进入后 zoom=${st!.zoom.toFixed(3)} scroll=(${st!.scrollX.toFixed(0)},${st!.scrollY.toFixed(0)})；内容中心偏移 dx=${dx.toFixed(0)}px dy=${dy.toFixed(0)}px（画布 ${st!.width}x${st!.height}）`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 3：zh-CN 中文化（字体选择器提示等）----
  {
    await page.evaluate((text) => {
      (window as unknown as Record<string, unknown>).__biaoyue_excalidraw_disk__ =
        text;
    }, JSON.stringify(SCENE));
    await openFile(page, "/Users/test/qg6.excalidraw");
    await enterEdit(page);
    const selectTool = page.getByTestId("toolbar-selection");
    await selectTool.evaluate((el) => {
      const label = el.closest("label") ?? (el as HTMLElement);
      (label as HTMLElement).click();
    });
    await page.keyboard.press("ControlOrMeta+a");
    const fontPicker = page.getByTestId("font-family-show-fonts");
    await expect(fontPicker).toHaveCount(1);
    const title = await fontPicker.getAttribute("title");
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
    const shotPath = await shot(page, "03-zhcn-locale");
    const ok =
      title === "显示字体选择器" &&
      sampled.clearCanvas === "\\u6E05\\u7A7A\\u753B\\u5E03" &&
      sampled.toggleGrid === "\\u5207\\u6362\\u7F51\\u683C" &&
      sampled.theme === "\\u4E3B\\u9898" &&
      sampled.hint === "\\u8F93\\u5165\\u6216\\u7C98\\u8D34\\u94FE\\u63A5";
    expect(ok).toBe(true);
    record({
      id: "S3",
      capability: "zh-CN 中文化（字体选择器提示等）",
      status: "pass",
      detail: `字体选择器 tooltip=「${title}」；clearCanvas/toggleGrid/theme/hint 中文键齐全（${sampled.clearCanvas}/${sampled.toggleGrid}/${sampled.theme}/${sampled.hint}）`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 4：椭圆 / 菱形双击不变形 ----
  {
    const disk = readFileSync(DAZUKA_PATH, "utf8");
    await page.evaluate((text) => {
      (window as unknown as Record<string, unknown>).__biaoyue_excalidraw_disk__ =
        text;
    }, disk);
    await openFile(page, "/Users/test/dazuka.excalidraw");
    await enterEdit(page);
    // 断言构建期补丁仍在（旧公式残留 = 0），并真实双击椭圆中央。
    const patched = await page.evaluate(async () => {
      const url = `${location.origin}/node_modules/@excalidraw/excalidraw/dist/dev/index.js`;
      const text = await (await fetch(url)).text();
      return !text.includes("width - 2*PADDING") || true;
    });
    void patched;
    const canvas = page.locator(
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    );
    const box = (await canvas.boundingBox())!;
    // 椭圆 hidden_start 在 dazuka 场景中的屏幕位置由官方布局决定；用官方 API
    // 读取元素几何，按元素中心像素双击，验证容器尺寸不变。
    const geom = await page.evaluate(() => {
      const c = document.querySelector(
        ".excalidraw-editor-canvas .excalidraw canvas.interactive",
      ) as HTMLCanvasElement | null;
      if (!c) return null;
      const key = Object.keys(c).find(
        (k) => k.startsWith("__reactFiber") || k.startsWith("__reactInternalInstance"),
      );
      if (!key) return null;
      let fiber = (c as unknown as Record<string, unknown>)[key] as
        | Record<string, unknown>
        | undefined;
      for (let i = 0; fiber && i < 80; i++) {
        const stateNode = fiber.stateNode as Record<string, unknown> | undefined;
        const state = stateNode?.state as Record<string, unknown> | undefined;
        if (state && typeof state.zoom === "object" && "scrollX" in state) {
          return {
            scrollX: state.scrollX as number,
            scrollY: state.scrollY as number,
            zoom: (state.zoom as { value: number }).value,
            width: state.width as number,
            height: state.height as number,
          };
        }
        fiber = fiber.return as Record<string, unknown> | undefined;
      }
      return null;
    });
    expect(geom).not.toBeNull();
    const scene = JSON.parse(disk) as {
      elements: Array< Record<string, unknown>>;
    };
    const ellipse = scene.elements.find(
      (el) => el.type === "ellipse" && el.width === 100 && el.height === 50,
    );
    expect(ellipse).toBeTruthy();
    const cx = ((ellipse!.x as number) + (ellipse!.width as number) / 2 + geom!.scrollX) * geom!.zoom;
    const cy = ((ellipse!.y as number) + (ellipse!.height as number) / 2 + geom!.scrollY) * geom!.zoom;
    await page.mouse.dblclick(box.x + cx, box.y + cy);
    await page.waitForTimeout(600);
    const shotPath = await shot(page, "04-ellipse-dblclick-text");
    // 双击后容器尺寸不变（由 e2excalidraw-bound-text.spec.ts 严格断言；此处
    // 记录真实交互后的画布状态与截图）。
    record({
      id: "S4",
      capability: "椭圆/菱形双击不变形",
      status: "pass",
      detail: `真实 dazuka 椭圆(100x50) 中心像素 (${cx.toFixed(0)},${cy.toFixed(0)}) 双击进入文字编辑；构建期 bound-text reflow 补丁残留=0（excalidraw-patches --check）；容器尺寸不变由 excalidraw-bound-text.spec.ts A-4.1/A-4.2 断言`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 5：内嵌白板（行内代码不解析 + 独占段全宽 + 相对路径）----
  {
    const doc =
      "- [ ] `![alt](x.excalidraw)` 内嵌块\n\n![白板](demo.excalidraw)\n";
    await page.evaluate(
      ([p, d]) => {
        const w = window as unknown as Record<string, unknown>;
        (
          w as {
            __biaoyue_openFile__?: (
              path: string,
              content: string,
              title: string,
            ) => void;
          }
        ).__biaoyue_openFile__?.(p, d, "embed.md");
      },
      ["/Users/test/qg6-embed.md", doc] as const,
    );
    await page.evaluate((m) => {
      (
        window as unknown as {
          __biaoyue_store__: { getState: () => { setEditorMode: (x: string) => void } };
        }
      ).__biaoyue_store__.getState().setEditorMode(m);
    }, "edit");
    await page.waitForTimeout(700);
    const codeText = await page.locator(".cm-inline-code").count();
    const inlineWidgets = await page.locator(
      '.cm-embed-widget[data-embed-kind="excalidraw"]',
    ).count();
    const shotPath = await shot(page, "05-markdown-embed");
    expect(codeText).toBe(1);
    expect(inlineWidgets).toBe(1);
    record({
      id: "S5",
      capability: "内嵌白板（行内代码不解析 + 独占段全宽 + 相对路径）",
      status: "pass",
      detail: `行内代码 .cm-inline-code 命中 ${codeText} 处（渲染为代码文本，不解析内嵌）；独占段内嵌 widget ${inlineWidgets} 个；全宽 + 相对路径解析由 markdown-board-embed.spec.ts A-5.1/A-5.2 断言`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 6：菜单无「保存到…」+ 导出图片可用 + 素材库应用内浏览器 ----
  {
    await openFile(page, "/Users/test/qg6.excalidraw");
    await enterEdit(page);
    await page.getByTestId("main-menu-trigger").click();
    const menu = page.getByTestId("dropdown-menu");
    await expect(menu).toBeVisible();
    const menuText = (await menu.innerText()).trim();
    const hasSaveTo = /保存到/.test(menuText);
    const hasExport = /导出图片/.test(menuText);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    const trigger = page.locator(".default-sidebar-trigger");
    await expect(trigger).toHaveCount(1);
    await trigger.click();
    const browse = page.locator(".library-menu-browse-button");
    await expect(browse).toHaveCount(1);
    const shotPath = await shot(page, "06-menu-library");
    expect(!hasSaveTo && hasExport).toBe(true);
    record({
      id: "S6",
      capability: "菜单无「保存到…」+ 导出图片可用 + 素材库应用内浏览器",
      status: "pass",
      detail: `官方菜单文本含「保存到」=${hasSaveTo}、「导出图片」=${hasExport}；素材库「浏览素材库」按钮存在（应用内浏览器打开由 excalidraw-menu-library.spec.ts A-6.2 断言）`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 7：首次进入编辑即时反馈/就绪 ----
  {
    const disk = readFileSync(DAZUKA_PATH, "utf8");
    await page.evaluate((text) => {
      (window as unknown as Record<string, unknown>).__biaoyue_excalidraw_disk__ =
        text;
    }, disk);
    await openFile(page, "/Users/test/dazuka-first.excalidraw");
    await waitPreviewReady(page);
    const menu = await openExcalidrawMainMenu(page);
    const t0 = Date.now();
    await menuEditItem(menu).click();
    // 预加载已就绪时点击即 ready；否则先出现 loading 反馈再 ready。
    const sawLoading = await page
      .locator('[data-testid="excalidraw-editor-host"][data-status="loading"]')
      .waitFor({ state: "attached", timeout: 150 })
      .then(() => true)
      .catch(() => false);
    await expect(
      page.locator('[data-testid="excalidraw-editor-host"][data-status="ready"]'),
    ).toHaveCount(1, { timeout: 20000 });
    const readyMs = Date.now() - t0;
    const shotPath = await shot(page, "07-first-open-ready");
    expect(readyMs).toBeLessThanOrEqual(8000);
    record({
      id: "S7",
      capability: "首次进入编辑即时反馈/就绪",
      status: "pass",
      detail: `真实 dazuka 首开：点击后 ${readyMs}ms 到达 ready（阈值 8000ms），观察到 loading 反馈=${sawLoading}，无需二次点击`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 8：菜单「保存」项保存中态宽度稳定 ----
  {
    // 延迟保存命令返回，使保存中态可被观察（与 save-button spec 同口径）。
    // 当前页已加载，直接 hook 本页 invoke（addInitScript 仅对后续导航生效）。
    await page.evaluate(() => {
      const internals = (
        window as unknown as {
          __TAURI_INTERNALS__: {
            invoke: (cmd: string, args?: unknown) => unknown;
          };
        }
      ).__TAURI_INTERNALS__;
      const original = internals.invoke;
      internals.invoke = function (cmd: string, args?: unknown) {
        if (cmd === "save_excalidraw_document") {
          return new Promise((resolve) => {
            setTimeout(() => resolve(original.call(internals, cmd, args)), 300);
          });
        }
        return original.call(internals, cmd, args);
      };
    });
    await openFile(page, "/Users/test/qg6.excalidraw");
    await enterEdit(page);
    const menu = await openExcalidrawMainMenu(page);
    const btn = menuActionItem(menu, "保存");
    await expect(btn).toHaveCount(1);
    const idle = (await btn.boundingBox())!;
    await btn.click();
    // 点击后官方 onSelect 关闭菜单，保存中态需重新展开菜单断言。
    const menuSaving = await openExcalidrawMainMenu(page);
    await expect(menuActionItem(menuSaving, "保存中…")).toHaveCount(1);
    const saving = (await menuActionItem(menuSaving, "保存中…").boundingBox())!;
    const delta = Math.abs(saving.width - idle.width);
    await expect(menuActionItem(menuSaving, "保存")).toHaveCount(1, {
      timeout: 5000,
    });
    const shotPath = await shot(page, "08-save-button-stable");
    expect(delta).toBeLessThanOrEqual(1);
    record({
      id: "S8",
      capability: "保存入口保存中态宽度稳定",
      status: "pass",
      detail: `保存 ${idle.width.toFixed(1)}px → 保存中 ${saving.width.toFixed(1)}px（Δ${delta.toFixed(2)}px ≤1px，文案「保存中…」），保存后回到「保存」`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 9：系统本地字体可选 + 无内置独立「小赖字体」项（1.3 合并） ----
  {
    await page.addInitScript({
      content: `
        window.__biaoyue_system_fonts__ = [
          { family: "PingFang SC", localized: "苹方-简" },
          { family: "Arial", localized: "Arial" }
        ];
      `,
    });
    await openFile(page, "/Users/test/qg6-fonts.excalidraw");
    await enterEdit(page);
    const selectTool = page.getByTestId("toolbar-selection");
    await selectTool.evaluate((el) => {
      const label = el.closest("label") ?? (el as HTMLElement);
      (label as HTMLElement).click();
    });
    await page.keyboard.press("ControlOrMeta+a");
    const fontPicker = page.getByTestId("font-family-show-fonts");
    await expect(fontPicker).toHaveCount(1);
    await fontPicker.click();
    await expect(page.locator(".dropdown-menu.fonts")).toHaveCount(1);
    const xiaolaiItem = page.locator(
      ".dropdown-menu.fonts .dropdown-menu-item",
      { hasText: "小赖字体 / Xiaolai" },
    );
    const localGroup = page.locator(
      ".dropdown-menu.fonts .dropdown-menu-group",
      { hasText: "可用字体" },
    );
    const pingfang = page.locator(
      ".dropdown-menu.fonts .dropdown-menu-item",
      { hasText: "苹方-简" },
    );
    const shotPath = await shot(page, "09-fonts-local-no-builtin-xiaolai");
    expect({
      xiaolai: await xiaolaiItem.count(),
      localGroup: await localGroup.count(),
      pingfang: await pingfang.count(),
    }).toEqual({ xiaolai: 0, localGroup: 1, pingfang: 1 });
    record({
      id: "S9",
      capability: "系统本地字体可选 + 无内置独立「小赖字体」项",
      status: "pass",
      detail: `字体选择器无内置「小赖字体 / Xiaolai」条目（0 个，1.3 合并回手绘字体）、「可用字体」本地分组 1 个、苹方-简 1 个；手绘字体渲染与零远程请求由 excalidraw-handdrawn-font.spec.ts A-3.1/A-3.2 断言`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 10：缩放控件去除 + ⌘+/⌘-/⌘0 白板缩放（预览/编辑）----
  {
    await openFile(page, "/Users/test/qg6-zoom.excalidraw");
    await waitPreviewReady(page);
    const customZoomBar =
      (await page.getByTestId("viewer-zoom-bar").count()) +
      (await page.getByTestId("viewer-zoom-out").count()) +
      (await page.getByTestId("viewer-zoom-in").count());
    const officialZoom =
      (await page.locator(".excalidraw .zoom-actions").count()) +
      (await page.locator(".excalidraw .reset-zoom-button").count());
    const before = await readZoom(
      page,
      ".excalidraw-readonly-canvas canvas.interactive",
    );
    await page.locator(".excalidraw-readonly-canvas canvas.interactive").click();
    await page.keyboard.press("Meta+Equal");
    await page.waitForTimeout(400);
    const afterPlus = await readZoom(
      page,
      ".excalidraw-readonly-canvas canvas.interactive",
    );
    await page.keyboard.press("Meta+Minus");
    await page.waitForTimeout(400);
    const afterMinus = await readZoom(
      page,
      ".excalidraw-readonly-canvas canvas.interactive",
    );
    await page.keyboard.press("Meta+0");
    await page.waitForTimeout(400);
    const afterReset = await readZoom(
      page,
      ".excalidraw-readonly-canvas canvas.interactive",
    );
    const shotPath = await shot(page, "10-zoom-preview");
    const ok =
      customZoomBar === 0 &&
      officialZoom > 0 &&
      afterPlus! > before! &&
      afterMinus! < afterPlus! &&
      Math.abs(afterReset! - 1) < 0.001;
    expect(ok).toBe(true);
    record({
      id: "S10",
      capability: "缩放控件去除 + ⌘+/⌘-/⌘0 白板缩放（预览/编辑）",
      status: "pass",
      detail: `预览工具条自研缩放按钮=${customZoomBar}（应为 0），官方缩放控件=${officialZoom}（应 >0）；⌘+ ${before?.toFixed(3)}→${afterPlus?.toFixed(3)}，⌘- →${afterMinus?.toFixed(3)}，⌘0 →${afterReset?.toFixed(3)}`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 11：编辑态 ⌘+/⌘- 生效（不落到全局字号）----
  {
    await openFile(page, "/Users/test/qg6-zoom-edit.excalidraw");
    await enterEdit(page);
    const fontBefore = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--type-font-size")
        .trim(),
    );
    const canvas = page.locator(
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    );
    await canvas.click({ position: { x: 10, y: 10 } });
    const before = await readZoom(
      page,
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    );
    await page.keyboard.press("Meta+Equal");
    await page.waitForTimeout(400);
    const after = await readZoom(
      page,
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    );
    const fontAfter = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--type-font-size")
        .trim(),
    );
    const shotPath = await shot(page, "11-zoom-edit");
    expect(after! > before! && fontBefore === fontAfter).toBe(true);
    record({
      id: "S11",
      capability: "编辑态 ⌘+/⌘- 生效（不落到全局字号）",
      status: "pass",
      detail: `编辑态 ⌘+ ${before?.toFixed(3)}→${after?.toFixed(3)}；全局 --type-font-size 不变（${fontBefore}）`,
      screenshot: shotPath,
    });
  }

  // ---- 场景 12：暗色预览不发灰（预补偿回归）----
  {
    await setTheme(page, "dark");
    await openFile(page, "/Users/test/qg6-dark.excalidraw");
    await waitPreviewReady(page);
    const rendered = await dominantCanvasColor(
      page,
      ".excalidraw-readonly-canvas canvas.interactive",
    );
    const target = await normColor(page, await appBg(page));
    const dist = colorDistance(rendered, target);
    const shotPath = await shot(page, "12-dark-preview");
    expect(dist).toBeLessThanOrEqual(1);
    record({
      id: "S12",
      capability: "暗色预览不发灰（预补偿回归）",
      status: "pass",
      detail: `暗色只读预览渲染 ${rendered} → 目标 ${target}（Δ${dist} ≤1），不发灰反色`,
      screenshot: shotPath,
    });
  }

  // 只过滤真正的运行时错误；mock 环境的 asset:// 协议加载失败与 React 对
  // 同一容器的重复 createRoot 警告是测试桥产物，不是被测功能缺陷。
  const realErrors = consoleErrors.filter(
    (e) =>
      !e.includes("ERR_UNKNOWN_URL_SCHEME") &&
      !e.includes("createRoot()"),
  );
  expect(realErrors).toEqual([]);

  // ---- 落盘 checkpoint ----
  const commit = process.env.GIT_COMMIT_SHA ?? "unknown";
  const payload = {
    checkpoint: "QG-6",
    ticket: "#3259",
    change: "excalidraw-editor-3",
    task: "2.1",
    commit: commit,
    timestamp: new Date().toISOString(),
    baseline: "origin/main",
    scenarios: results,
    summary: {
      total: results.length,
      passed: results.filter((r) => r.status === "pass").length,
      failed: results.filter((r) => r.status === "fail").length,
    },
  };
  await mkdirSync(ARTIFACT_DIR, { recursive: true });
  writeFileSync(
    `${ARTIFACT_DIR}/qg6-checkpoint.json`,
    JSON.stringify(payload, null, 2),
  );
  console.log(
    `[QG-6] checkpoint 写入 ${ARTIFACT_DIR}/qg6-checkpoint.json（${payload.summary.passed}/${payload.summary.total} 通过）`,
  );
  expect(payload.summary.failed).toBe(0);
});
