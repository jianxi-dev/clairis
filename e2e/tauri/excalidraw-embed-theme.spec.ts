import { test, expect, type Page } from "@playwright/test";

/**
 * 内嵌白板主题跟随（excalidraw-editor-5 1.4 / A-4.1）。
 *
 * 断言（功能语言）：
 * - 亮 / 暖应用主题下内嵌编辑态与预览态都不再暗色：官方 theme 为 light，
 *   宿主声明的画布底色 = 当前 `--app-bg` 原值；
 * - 暗色下正确发暗：官方 theme 为 dark，宿主声明预补偿底色（非 `--app-bg`
 *   原值），画面实际渲染落在 `--app-bg`；
 * - 切换应用主题后内嵌编辑态与预览态都自动刷新（无需重开文档）；
 * - 零真实 console error（既有 asset 协议噪声过滤）。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const SCENE = {
  type: "excalidraw",
  version: 2,
  source: "biaoyue",
  elements: [
    {
      id: "r1",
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
      customData: undefined,
    },
  ],
  appState: { viewBackgroundColor: "#ff0000", gridSize: null },
  files: {},
};

const DOC_PATH = "/Users/test/embed-theme.md";
const BOARD_PATH = "/Users/test/theme-board.excalidraw";

/** 内嵌白板既有的 asset:// 媒体探测噪声（与本功能无关，过滤）。 */
function isKnownNoise(text: string): boolean {
  return text.includes("ERR_UNKNOWN_URL_SCHEME");
}

async function seedBoard(page: Page) {
  await page.evaluate(
    ([path, scene]) => {
      (
        window as unknown as {
          __biaoyue_excalidraw_disk_map__: Record<string, string>;
        }
      ).__biaoyue_excalidraw_disk_map__ = { [path]: JSON.stringify(scene) };
    },
    [BOARD_PATH, SCENE] as const,
  );
}

async function openDoc(page: Page, mode: "edit" | "preview") {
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
      ).__biaoyue_openFile__?.(p, d, "embed-theme.md");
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

/** 读内嵌只读视图宿主声明的主题 / 底色，以及官方引擎实际 theme class。 */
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
  const shot = await page.locator(canvasSelector).first().screenshot();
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
    }, shot.toString("base64"));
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

test("内嵌编辑态主题跟随：亮 / 暖不暗、暗色发暗（A-4.1）", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page);

  await openDoc(page, "edit");
  const widget = page.locator('.cm-embed-widget[data-embed-kind="excalidraw"]');
  await expect(widget.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(700);

  for (const theme of ["light", "warm", "dark"]) {
    await setTheme(page, theme);
    await page.waitForTimeout(700);
    const state = await readEmbedThemeState(page, "edit");
    expect(state.theme).toBe(theme);
    expect(state.appBg).toBeTruthy();

    if (theme === "dark") {
      // 暗色：官方 theme 为 dark，宿主声明预补偿底色（≠ --app-bg 原值）。
      expect(state.engineTheme).toBe("dark");
      expect(state.canvasBg).not.toBe(state.appBg);
      const rendered = await dominantCanvasColor(
        page,
        ".cm-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
      );
      const target = await normColor(page, state.appBg);
      expect(colorDistance(rendered, target)).toBeLessThanOrEqual(1);
    } else {
      // 亮 / 暖：官方 theme 为 light，宿主声明 --app-bg 原值（不再暗色）。
      expect(state.engineTheme).toBe("light");
      expect(state.canvasBg).toBe(state.appBg);
      const rendered = await dominantCanvasColor(
        page,
        ".cm-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
      );
      const target = await normColor(page, state.appBg);
      expect(colorDistance(rendered, target)).toBeLessThanOrEqual(1);
    }
  }

  expect(consoleErrors).toEqual([]);
});

test("内嵌预览态主题跟随：亮 / 暖不暗、暗色发暗（A-4.1）", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page);

  await openDoc(page, "preview");
  const host = page.locator(".preview-embed-excalidraw");
  await expect(host).toHaveCount(1);
  await expect(host.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });
  await page.waitForTimeout(700);

  for (const theme of ["light", "warm", "dark"]) {
    await setTheme(page, theme);
    await page.waitForTimeout(700);
    const state = await readEmbedThemeState(page, "preview");
    expect(state.theme).toBe(theme);

    if (theme === "dark") {
      expect(state.engineTheme).toBe("dark");
      expect(state.canvasBg).not.toBe(state.appBg);
      const rendered = await dominantCanvasColor(
        page,
        ".preview-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
      );
      const target = await normColor(page, state.appBg);
      expect(colorDistance(rendered, target)).toBeLessThanOrEqual(1);
    } else {
      expect(state.engineTheme).toBe("light");
      expect(state.canvasBg).toBe(state.appBg);
      const rendered = await dominantCanvasColor(
        page,
        ".preview-embed-excalidraw-canvas .excalidraw-readonly-canvas canvas.interactive",
      );
      const target = await normColor(page, state.appBg);
      expect(colorDistance(rendered, target)).toBeLessThanOrEqual(1);
    }
  }

  expect(consoleErrors).toEqual([]);
});

test("切换主题实时刷新：不重开文档，编辑态与预览态都更新（A-4.1）", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !isKnownNoise(msg.text()))
      consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => consoleErrors.push(String(err)));
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await seedBoard(page);

  // 编辑态：亮 → 暗 → 暖，宿主声明主题随之变化（同一文档，未重开）。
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

  // 预览态：同一文档切到预览，重复切换同样实时刷新。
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

  expect(consoleErrors).toEqual([]);
});
