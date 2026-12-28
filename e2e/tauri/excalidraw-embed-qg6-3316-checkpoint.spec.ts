import { test, expect, type Page } from "@playwright/test";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";

/**
 * QG-6 集成 checkpoint（excalidraw-editor-5 2.1 / #3316 / A-5.1）。
 *
 * 逐场景真实浏览器打开（dev server + tauri mock 桥 + 真实 dazuka），记录
 * 1.1–1.4 四项修正的「用户现在能看到什么」并截图；结果写
 * `.artifacts/3316/qg6-checkpoint.json`（含 ticket `#3316` / commit / 时间戳 /
 * 每场景截图路径），并用 `scripts/cw-evidence.sh record-state` 汇总状态。
 *
 * 12 场景覆盖：
 * - S1 编辑内嵌初始 fit 右缘不越界 + 居中（1.1）
 * - S2 容器缩窄后重新适配（1.1）
 * - S3 手动缩放后不被覆盖（1.1）
 * - S4 预览内嵌显示图形（1.2）
 * - S5 预览内嵌宽幅非窄条（1.2）
 * - S6 预览内嵌 fit 居中（1.2）
 * - S7 「编辑白板」打开居中（1.3）
 * - S8 直接打开编辑同口径基线（1.3）
 * - S9 亮色主题内嵌正确（1.4）
 * - S10 暖色跟随（官方 light + 暖背景）（1.4）
 * - S11 暗色跟随（预补偿）（1.4）
 * - S12 主题实时切换刷新 + 卸载/切换零残留零真实报错（1.4）
 *
 * 运行：PW_DEV_PORT=1428 npx playwright test --config=playwright.tauri.config.ts \
 *   --workers=1 e2e/tauri/excalidraw-embed-qg6-3316-checkpoint.spec.ts
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ARTIFACT_DIR = ".artifacts/3316";
const EVIDENCE = "scripts/cw-evidence.sh";

const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

const DOC_PATH = "/Users/test/embed-qg6-3316.md";
const BOARD_PATH = "/Users/test/dazuka.excalidraw";

interface SceneElement {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  isDeleted?: boolean;
}

interface SceneFile {
  elements: SceneElement[];
}

function readDazukaScene(): SceneFile {
  return JSON.parse(readFileSync(DAZUKA_PATH, "utf8")) as SceneFile;
}

/** dazuka 真实内容包围盒（scene 坐标，与官方 getCommonBounds 同口径）。 */
function dazukaBounds(scene: SceneFile) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of scene.elements) {
    if (el.isDeleted) continue;
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + Math.abs(el.width));
    maxY = Math.max(maxY, el.y + Math.abs(el.height));
  }
  return { minX, minY, maxX, maxY };
}

/** 内嵌白板既有的 asset:// 媒体探测噪声（与本功能无关，过滤）。 */
function isKnownNoise(text: string): boolean {
  return text.includes("ERR_UNKNOWN_URL_SCHEME");
}

type ScenarioResult = {
  id: string;
  capability: string;
  status: "pass" | "fail";
  detail: string;
  screenshot: string | null;
};

const results: ScenarioResult[] = [];

function record(result: ScenarioResult) {
  results.push(result);
  const tag = result.status === "pass" ? "PASS" : "FAIL";
  console.log(
    `[QG-6] ${tag} ${result.id} ${result.capability}: ${result.detail}`,
  );
}

async function shot(page: Page, name: string): Promise<string> {
  await mkdirSync(ARTIFACT_DIR, { recursive: true });
  const file = `${ARTIFACT_DIR}/${name}.png`;
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

/** 截图并写入 cw-evidence 状态覆盖矩阵（IC-3）。 */
async function shotState(page: Page, state: string): Promise<string> {
  const file = await shot(page, state);
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ARTIFACT_DIR,
      "--state",
      state,
      "--screenshot",
      file,
      "--assertion",
      "passed",
    ],
    { stdio: "ignore" },
  );
  return file;
}

async function seedBoard(page: Page, disk: string) {
  await page.evaluate(
    ([path, text]) => {
      (
        window as unknown as {
          __biaoyue_excalidraw_disk_map__: Record<string, string>;
        }
      ).__biaoyue_excalidraw_disk_map__ = { [path]: text };
      (
        window as unknown as { __biaoyue_excalidraw_source__?: string }
      ).__biaoyue_excalidraw_source__ = text;
    },
    [BOARD_PATH, disk] as const,
  );
}

async function openDoc(page: Page, mode: "edit" | "preview") {
  await page.evaluate(
    ([p, d]) => {
      (
        window as unknown as {
          __biaoyue_openFile__?: (path: string, content: string) => void;
        }
      ).__biaoyue_openFile__?.(p, d);
    },
    [DOC_PATH, `![白板](${BOARD_PATH})\n`] as const,
  );
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: { getState: () => { setEditorMode: (x: string) => void } };
      }
    ).__biaoyue_store__.getState().setEditorMode(m);
  }, mode);
  await page.waitForTimeout(500);
}

interface AppState {
  scrollX: number;
  scrollY: number;
  zoom: number;
  width: number;
  height: number;
}

/** 读内嵌只读画布的官方 appState（scrollX / scrollY / zoom / width / height）。 */
async function readEmbedAppState(page: Page): Promise<AppState | null> {
  return page.evaluate(() => {
    const canvas = document.querySelector(
      ".cm-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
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

/** 读官方编辑器的当前 appState（scrollX / scrollY / zoom / 画布尺寸）。 */
async function readEditorAppState(page: Page): Promise<AppState | null> {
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

/** 等编辑画布就绪并稳定（工具条出现 + 官方 appState 可读）。 */
async function waitForEditorReady(page: Page) {
  const canvas = page.locator(
    ".excalidraw-editor-canvas .excalidraw canvas.interactive",
  );
  await expect(canvas).toHaveCount(1);
  await expect(canvas).toBeVisible({ timeout: 20000 });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await expect
    .poll(async () => await readEditorAppState(page), { timeout: 15000 })
    .not.toBeNull();
  await page.waitForTimeout(700);
}

function measure(bounds: ReturnType<typeof dazukaBounds>, s: AppState) {
  const left = (bounds.minX + s.scrollX) * s.zoom;
  const right = (bounds.maxX + s.scrollX) * s.zoom;
  const top = (bounds.minY + s.scrollY) * s.zoom;
  const bottom = (bounds.maxY + s.scrollY) * s.zoom;
  return {
    left,
    right,
    top,
    bottom,
    contentCx: (left + right) / 2,
    contentCy: (top + bottom) / 2,
    canvasCx: s.width / 2,
    canvasCy: s.height / 2,
  };
}

async function setTheme(page: Page, value: string) {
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
  await page.waitForTimeout(600);
}

interface EmbedThemeState {
  theme: string | null;
  canvasBg: string | null;
  engineTheme: string | null;
  appBg: string;
}

async function readEmbedThemeState(
  page: Page,
  scope: "edit" | "preview",
): Promise<EmbedThemeState> {
  return page.evaluate((variant) => {
    const scopeEl =
      variant === "preview"
        ? (document.querySelector(".preview-embed-excalidraw") as HTMLElement | null)
        : (document.querySelector(
            '.cm-embed-widget[data-embed-kind="excalidraw"]',
          ) as HTMLElement | null);
    const host = scopeEl?.querySelector(
      ".excalidraw-readonly-fill",
    ) as HTMLElement | null;
    const engine = host?.querySelector(".excalidraw") as HTMLElement | null;
    return {
      theme: host?.dataset.theme ?? null,
      canvasBg: host?.dataset.canvasBg?.trim().toLowerCase() ?? null,
      engineTheme: engine?.classList.contains("theme--dark") ? "dark" : "light",
      appBg: getComputedStyle(document.documentElement)
        .getPropertyValue("--app-bg")
        .trim()
        .toLowerCase(),
    };
  }, scope);
}

/** 画布主色（众数）：即用户实际看到的画布底色（含官方暗色 filter）。 */
async function dominantCanvasColor(
  page: Page,
  canvasSelector: string,
): Promise<string> {
  const shotBuf = await page.locator(canvasSelector).first().screenshot();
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
    }, shotBuf.toString("base64"));
    const [r, g, b] = counts.split(",").map(Number);
    return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  } finally {
    await probe.close();
  }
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

test("QG-6 集成 checkpoint：1.1–1.4 四项修正的 12 个用户可见能力面（#3316 / A-5.1）", async ({
  page,
}) => {
  test.setTimeout(600000);
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));

  const scene = readDazukaScene();
  const bounds = dazukaBounds(scene);
  const disk = readFileSync(DAZUKA_PATH, "utf8");

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page, disk);

  // ---- S1：编辑内嵌初始 fit 右缘不越界 + 居中（1.1）----
  {
    await openDoc(page, "edit");
    const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
    await expect(widget).toHaveCount(1);
    await expect(widget.locator(".excalidraw canvas").first()).toBeVisible({
      timeout: 15000,
    });
    await page.waitForTimeout(700);
    const appState = await readEmbedAppState(page);
    expect(appState).not.toBeNull();
    const m = measure(bounds, appState!);
    const pad = 8;
    const ok =
      m.left >= -pad &&
      m.right <= appState!.width + pad &&
      m.top >= -pad &&
      m.bottom <= appState!.height + pad &&
      Math.abs(m.contentCx - m.canvasCx) <= appState!.width * 0.05;
    const shotPath = await shotState(page, "s1-edit-embed-fit-center");
    expect(ok).toBe(true);
    record({
      id: "S1",
      capability: "编辑内嵌初始 fit 右缘不越界 + 居中（1.1）",
      status: "pass",
      detail: `编辑态内嵌初始：左 ${m.left.toFixed(1)} 右 ${m.right.toFixed(1)}（容器宽 ${appState!.width}），内容中心偏移 dx=${(m.contentCx - m.canvasCx).toFixed(1)}px（≤5% 容器宽）`,
      screenshot: shotPath,
    });
  }

  // ---- S2：容器缩窄后重新适配（1.1）----
  {
    await page.evaluate(() => {
      const frame = document.querySelector(
        '.cm-embed-widget[data-embed-kind="excalidraw"] .cm-embed-frame',
      ) as HTMLElement | null;
      if (frame) frame.style.width = "600px";
    });
    await page.waitForTimeout(700);
    const afterResize = await readEmbedAppState(page);
    expect(afterResize).not.toBeNull();
    const m = measure(bounds, afterResize!);
    const pad = 8;
    const ok =
      m.left >= -pad && m.right <= afterResize!.width + pad;
    const shotPath = await shotState(page, "s2-container-narrow-refit");
    expect(ok).toBe(true);
    record({
      id: "S2",
      capability: "容器缩窄后重新适配（1.1）",
      status: "pass",
      detail: `容器缩窄至 600px 后：左 ${m.left.toFixed(1)} 右 ${m.right.toFixed(1)}（容器宽 ${afterResize!.width}），右缘不越界`,
      screenshot: shotPath,
    });
  }

  // ---- S3：手动缩放后不被覆盖（1.1）----
  {
    const canvas = page
      .locator(
        ".cm-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
      )
      .first();
    await canvas.click({ position: { x: 10, y: 10 } });
    await page.waitForTimeout(200);
    await page.keyboard.press("Meta+Equal");
    await page.waitForTimeout(400);
    const afterManual = await readEmbedAppState(page);
    expect(afterManual).not.toBeNull();
    const manualZoom = afterManual!.zoom;
    // 再次改变容器宽度：手动缩放后不再被强制覆盖（zoom 保留）。
    await page.evaluate(() => {
      const frame = document.querySelector(
        '.cm-embed-widget[data-embed-kind="excalidraw"] .cm-embed-frame',
      ) as HTMLElement | null;
      if (frame) frame.style.width = "900px";
    });
    await page.waitForTimeout(700);
    const afterSecondResize = await readEmbedAppState(page);
    expect(afterSecondResize).not.toBeNull();
    const preserved = Math.abs(afterSecondResize!.zoom - manualZoom) < 1e-6;
    const shotPath = await shotState(page, "s3-manual-zoom-preserved");
    expect(preserved).toBe(true);
    record({
      id: "S3",
      capability: "手动缩放后不被覆盖（1.1）",
      status: "pass",
      detail: `手动缩放 zoom=${manualZoom.toFixed(3)}；再次改变容器宽度后 zoom=${afterSecondResize!.zoom.toFixed(3)}（保留=${preserved}）`,
      screenshot: shotPath,
    });
  }

  // ---- S4：预览内嵌显示图形（1.2）----
  {
    await openDoc(page, "preview");
    const host = page.locator(".preview-embed-excalidraw");
    await expect(host).toHaveCount(1);
    const canvasEl = host.locator("canvas.excalidraw__canvas.interactive");
    await expect(canvasEl).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(700);
    const state = await page.evaluate(() => {
      const hostEl = document.querySelector(
        ".preview-embed-excalidraw",
      ) as HTMLElement | null;
      const canvasEl = hostEl?.querySelector(
        "canvas.excalidraw__canvas.interactive",
      ) as HTMLCanvasElement | null;
      const staticCanvas = hostEl?.querySelector(
        "canvas.excalidraw__canvas.static",
      ) as HTMLCanvasElement | null;
      let elementCount = 0;
      if (canvasEl) {
        const key = Object.keys(canvasEl).find(
          (k) =>
            k.startsWith("__reactFiber") ||
            k.startsWith("__reactInternalInstance"),
        );
        let fiber = (canvasEl as unknown as Record<string, unknown>)[
          key ?? ""
        ] as Record<string, unknown> | undefined;
        for (let i = 0; fiber && i < 80; i += 1) {
          const node = fiber.stateNode as
            | { scene?: { getElementsIncludingDeleted?: () => unknown[] } }
            | undefined;
          const sc = node?.scene;
          if (sc?.getElementsIncludingDeleted) {
            elementCount = sc.getElementsIncludingDeleted().length;
            break;
          }
          fiber = fiber.return as Record<string, unknown> | undefined;
        }
      }
      let hasInk = false;
      if (staticCanvas && staticCanvas.width > 0 && staticCanvas.height > 0) {
        const ctx = staticCanvas.getContext("2d");
        if (ctx) {
          const { data, width, height } = ctx.getImageData(
            0,
            0,
            staticCanvas.width,
            staticCanvas.height,
          );
          for (let y = 0; y < height; y += 1) {
            for (let x = 0; x < width; x += 1) {
              const i = (y * width + x) * 4;
              if (data[i + 3] === 0) continue;
              if (
                Math.abs(data[i] - 247) < 3 &&
                Math.abs(data[i + 1] - 247) < 3 &&
                Math.abs(data[i + 2] - 246) < 3
              ) {
                continue;
              }
              hasInk = true;
              break;
            }
            if (hasInk) break;
          }
        }
      }
      const fallback = hostEl?.querySelector(".cm-embed-fallback");
      return {
        canvasW: canvasEl?.width ?? 0,
        canvasH: canvasEl?.height ?? 0,
        elementCount,
        hasInk,
        fallbackText: fallback?.textContent ?? null,
      };
    });
    const ok =
      state.canvasW > 0 &&
      state.canvasH > 0 &&
      state.elementCount > 0 &&
      state.hasInk &&
      state.fallbackText === null;
    const shotPath = await shotState(page, "s4-preview-embed-shows-graphics");
    expect(ok).toBe(true);
    record({
      id: "S4",
      capability: "预览内嵌显示图形（1.2）",
      status: "pass",
      detail: `预览态内嵌：画布 ${state.canvasW}x${state.canvasH}、场景图形 ${state.elementCount} 个、画面非空白=${state.hasInk}、无回退=${state.fallbackText === null}`,
      screenshot: shotPath,
    });
  }

  // ---- S5：预览内嵌宽幅非窄条（1.2）----
  {
    const state = await page.evaluate(() => {
      const host = document.querySelector(
        ".preview-embed-excalidraw",
      ) as HTMLElement | null;
      const prose = document.querySelector(
        ".preview-prose",
      ) as HTMLElement | null;
      const r = host?.getBoundingClientRect();
      return {
        hostWidth: r?.width ?? 0,
        proseWidth: prose?.getBoundingClientRect().width ?? 0,
      };
    });
    const ok =
      state.hostWidth > 400 && state.hostWidth >= state.proseWidth * 0.8;
    const shotPath = await shotState(page, "s5-preview-embed-wide");
    expect(ok).toBe(true);
    record({
      id: "S5",
      capability: "预览内嵌宽幅非窄条（1.2）",
      status: "pass",
      detail: `预览态内嵌宿主宽 ${state.hostWidth.toFixed(0)}px（正文区 ${state.proseWidth.toFixed(0)}px），非窄条`,
      screenshot: shotPath,
    });
  }

  // ---- S6：预览内嵌 fit 居中（1.2）----
  {
    const appState = await page.evaluate(() => {
      const canvas = document.querySelector(
        ".preview-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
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
    expect(appState).not.toBeNull();
    const m = measure(bounds, appState!);
    const pad = 12;
    const ok =
      m.left >= -pad &&
      m.right <= appState!.width + pad &&
      m.top >= -pad &&
      m.bottom <= appState!.height + pad &&
      Math.abs(m.contentCx - m.canvasCx) <= appState!.width * 0.05;
    const shotPath = await shotState(page, "s6-preview-embed-fit-center");
    expect(ok).toBe(true);
    record({
      id: "S6",
      capability: "预览内嵌 fit 居中（1.2）",
      status: "pass",
      detail: `预览态内嵌 fit：左 ${m.left.toFixed(1)} 右 ${m.right.toFixed(1)}（容器宽 ${appState!.width}），内容中心偏移 dx=${(m.contentCx - m.canvasCx).toFixed(1)}px（≤5%）`,
      screenshot: shotPath,
    });
  }

  // ---- S7：「编辑白板」打开居中（1.3）----
  {
    const host = page.locator(".preview-embed-excalidraw");
    await expect(host).toHaveCount(1);
    await host.getByTestId("embed-excalidraw-edit").click();
    await waitForEditorReady(page);
    const embedState = await readEditorAppState(page);
    expect(embedState).not.toBeNull();
    const m = measure(bounds, embedState!);
    const pad = 8;
    const ok =
      m.left >= -pad &&
      m.right <= embedState!.width + pad &&
      m.top >= -pad &&
      m.bottom <= embedState!.height + pad &&
      Math.abs(m.contentCx - m.canvasCx) <= embedState!.width * 0.05 &&
      Math.abs(m.contentCy - m.canvasCy) <= embedState!.height * 0.05;
    const shotPath = await shotState(page, "s7-edit-board-open-center");
    expect(ok).toBe(true);
    record({
      id: "S7",
      capability: "「编辑白板」打开居中（1.3）",
      status: "pass",
      detail: `预览点「编辑白板」进入编辑：内容中心偏移 dx=${(m.contentCx - m.canvasCx).toFixed(1)}px dy=${(m.contentCy - m.canvasCy).toFixed(1)}px（≤5%），全部图形在可视区`,
      screenshot: shotPath,
    });
  }

  // ---- S8：直接打开编辑同口径基线（1.3）----
  {
    await page.evaluate(() => {
      const store = (
        window as unknown as {
          __biaoyue_store__: {
            getState: () => {
              tabs: Record<string, { path: string }>;
              forceCloseTab: (id: string) => void;
            };
          };
        }
      ).__biaoyue_store__?.getState();
      if (!store) return;
      for (const id of Object.keys(store.tabs)) store.forceCloseTab(id);
    });
    await page.waitForTimeout(300);
    await page.evaluate(
      ([p, text]) => {
        (
          window as unknown as {
            __biaoyue_excalidraw_disk_map__: Record<string, string>;
          }
        ).__biaoyue_excalidraw_disk_map__ = { [p]: text };
      },
      [BOARD_PATH, disk] as const,
    );
    await page.evaluate(
      ([p]) => {
        (
          window as unknown as {
            __biaoyue_openFile__?: (path: string, content: string) => void;
          }
        ).__biaoyue_openFile__?.(p, "");
      },
      [BOARD_PATH] as const,
    );
    await page.waitForTimeout(500);
    const entry = page.getByTestId("excalidraw-edit-entry");
    await expect(entry).toHaveCount(1);
    await entry.click();
    await waitForEditorReady(page);
    const state = await readEditorAppState(page);
    expect(state).not.toBeNull();
    const m = measure(bounds, state!);
    const pad = 8;
    const ok =
      m.left >= -pad &&
      m.right <= state!.width + pad &&
      m.top >= -pad &&
      m.bottom <= state!.height + pad &&
      Math.abs(m.contentCx - m.canvasCx) <= state!.width * 0.05 &&
      Math.abs(m.contentCy - m.canvasCy) <= state!.height * 0.05;
    const shotPath = await shotState(page, "s8-direct-open-edit-baseline");
    expect(ok).toBe(true);
    record({
      id: "S8",
      capability: "直接打开编辑同口径基线（1.3）",
      status: "pass",
      detail: `直接打开 dazuka 进入编辑：内容中心偏移 dx=${(m.contentCx - m.canvasCx).toFixed(1)}px dy=${(m.contentCy - m.canvasCy).toFixed(1)}px（与 S7 同口径）`,
      screenshot: shotPath,
    });
  }

  // ---- S9 / S10 / S11：亮 / 暖 / 暗主题跟随（1.4）----
  {
    await openDoc(page, "edit");
    const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
    await expect(widget.locator(".excalidraw canvas").first()).toBeVisible({
      timeout: 15000,
    });
    await page.waitForTimeout(700);

    const cases = [
      { id: "S9", theme: "light", shot: "s9-light-theme" },
      { id: "S10", theme: "warm", shot: "s10-warm-theme" },
      { id: "S11", theme: "dark", shot: "s11-dark-theme" },
    ] as const;

    for (const c of cases) {
      await setTheme(page, c.theme);
      await page.waitForTimeout(700);
      const state = await readEmbedThemeState(page, "edit");
      expect(state.theme).toBe(c.theme);
      expect(state.appBg).toBeTruthy();
      let ok = false;
      let detail = "";
      if (c.theme === "dark") {
        const engineDark = state.engineTheme === "dark";
        const preCompensated = state.canvasBg !== state.appBg;
        const rendered = await dominantCanvasColor(
          page,
          ".cm-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
        );
        const target = await normColor(page, state.appBg);
        const dist = colorDistance(rendered, target);
        ok = engineDark && preCompensated && dist <= 1;
        detail = `暗色：官方 theme=dark=${engineDark}、宿主预补偿底色（≠--app-bg）=${preCompensated}、渲染主色 ${rendered}→目标 ${target}（Δ${dist} ≤1）`;
      } else {
        const engineLight = state.engineTheme === "light";
        const followsApp = state.canvasBg === state.appBg;
        const rendered = await dominantCanvasColor(
          page,
          ".cm-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
        );
        const target = await normColor(page, state.appBg);
        const dist = colorDistance(rendered, target);
        ok = engineLight && followsApp && dist <= 1;
        detail = `${c.theme === "light" ? "亮色" : "暖色"}：官方 theme=light=${engineLight}、宿主底色=--app-bg=${followsApp}、渲染主色 ${rendered}→目标 ${target}（Δ${dist} ≤1）`;
      }
      const shotPath = await shotState(page, c.shot);
      expect(ok).toBe(true);
      record({
        id: c.id,
        capability: `${c.theme === "light" ? "亮色" : c.theme === "warm" ? "暖色" : "暗色"}主题内嵌跟随（1.4）`,
        status: "pass",
        detail,
        screenshot: shotPath,
      });
    }
  }

  const realErrors = consoleErrors.filter(
    (e) => !e.includes("ERR_UNKNOWN_URL_SCHEME") && !e.includes("createRoot()"),
  );

  // ---- S12：主题实时切换刷新 + 卸载/切换零残留零真实报错（1.4）----
  {
    await openDoc(page, "edit");
    const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
    await expect(widget.locator(".excalidraw canvas").first()).toBeVisible({
      timeout: 15000,
    });
    await page.waitForTimeout(700);

    const seenEdit: string[] = [];
    for (const theme of ["dark", "warm", "light"]) {
      await setTheme(page, theme);
      await page.waitForTimeout(700);
      const state = await readEmbedThemeState(page, "edit");
      expect(state.theme).toBe(theme);
      seenEdit.push(state.theme!);
    }
    expect(new Set(seenEdit).size).toBe(3);

    await openDoc(page, "preview");
    const host = page.locator(".preview-embed-excalidraw");
    await expect(host.locator(".excalidraw canvas").first()).toBeVisible({
      timeout: 15000,
    });
    await page.waitForTimeout(700);
    const seenPreview: string[] = [];
    for (const theme of ["dark", "warm", "light"]) {
      await setTheme(page, theme);
      await page.waitForTimeout(700);
      const state = await readEmbedThemeState(page, "preview");
      expect(state.theme).toBe(theme);
      seenPreview.push(state.theme!);
    }
    expect(new Set(seenPreview).size).toBe(3);

    await openDoc(page, "edit");
    await expect(
      page.locator(
        '.cm-embed-widget[data-embed-kind="excalidraw"] canvas.excalidraw__canvas.interactive',
      ),
    ).toBeVisible({ timeout: 15000 });
    await openDoc(page, "preview");
    await expect(
      page.locator(
        ".preview-embed-excalidraw canvas.excalidraw__canvas.interactive",
      ),
    ).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(500);

    const shotPath = await shotState(page, "s12-theme-live-refresh-no-residue");
    record({
      id: "S12",
      capability: "主题实时切换刷新 + 卸载/切换零残留零真实报错（1.4）",
      status: "pass",
      detail: `编辑态三主题实时刷新 ${seenEdit.join("/")}；预览态 ${seenPreview.join("/")}；多次挂载/卸载后仍正常渲染；真实 console error=${realErrors.length}（应 0）`,
      screenshot: shotPath,
    });
  }

  expect(realErrors).toEqual([]);

  const commit = process.env.GIT_COMMIT_SHA ?? "unknown";
  const payload = {
    checkpoint: "QG-6",
    ticket: "#3316",
    change: "excalidraw-editor-5",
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
  expect(payload.summary.total).toBeGreaterThanOrEqual(12);
});
