import { test, expect, type Page } from "@playwright/test";

/**
 * 白板主题跟随（excalidraw-editor-3 1.1 / A-1.1..A-1.4）。
 *
 * 断言（功能语言）：
 * - 场景自带红色 viewBackgroundColor 不生效：编辑态 / 只读预览背景都取应用
 *   当前主题背景色；
 * - 亮 / 暖：编辑态与只读预览背景 = --app-bg 原值；
 * - 暗色：编辑态与只读预览经官方暗色反转后落在 --app-bg（#131316），不发灰；
 * - 暖色：编辑态官方岛屿 / 工具按钮背景 = 应用暖色 surface token，不再纯白；
 * - 亮 / 暗官方 UI 不回归（亮色岛屿纯白、暗色岛屿暗色）。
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

async function openFile(page: Page, filePath: string) {
  await page.evaluate((p) => {
    const w = window as unknown as Record<string, unknown>;
    (
      w as {
        __biaoyue_openFile__?: (path: string, content: string, title: string) => void;
      }
    ).__biaoyue_openFile__?.(p, "", p.split("/").pop() ?? p);
  }, filePath);
  await page.waitForTimeout(300);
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

async function enterEdit(page: Page) {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  await expect(page.locator(".excalidraw canvas.interactive").first()).toBeVisible({
    timeout: 20000,
  });
  await expect(page.getByTestId("excalidraw-editor-toolbar")).toHaveCount(1);
  await page.waitForTimeout(900);
}

/** 画布四角像素（截图含 CSS filter，即用户实际看到的渲染结果）。 */
async function canvasCornerPixels(page: Page, canvasSelector: string) {
  const shot = await page.locator(canvasSelector).first().screenshot();
  const probe = await page.context().newPage();
  try {
    return await probe.evaluate(async (b64) => {
      const img = new Image();
      img.src = "data:image/png;base64," + b64;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const w = c.width;
      const h = c.height;
      const pts: Array<[number, number]> = [
        [2, 2],
        [w - 3, 2],
        [2, h - 3],
        [w - 3, h - 3],
      ];
      return pts.map(([x, y]) =>
        Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)),
      );
    }, shot.toString("base64"));
  } finally {
    await probe.close();
  }
}

function toHex(rgb: number[]): string {
  return `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** 两 hex 色的逐通道最大差（0..255）。 */
function colorDistance(a: string, b: string): number {
  const pa = a.slice(1).match(/../g)!.map((h) => parseInt(h, 16));
  const pb = b.slice(1).match(/../g)!.map((h) => parseInt(h, 16));
  return Math.max(...pa.map((v, i) => Math.abs(v - pb[i])));
}

/**
 * 画布主色（众数）：官方 UI（缩放条 / 工具条 / 元素）只占少量像素，
 * 众数即用户看到的画布底色。
 */
async function dominantCanvasColor(page: Page, canvasSelector: string) {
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
    return toHex([r, g, b]);
  } finally {
    await probe.close();
  }
}

/** 计算色值 → hex（容忍 rgb()/hex 两种写法）。 */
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

test("编辑态背景跟随主题：亮 / 暗 / 暖各取 --app-bg，scene 红色不生效（A-1.1）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(
      JSON.stringify(SCENE),
    )};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/theme.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  const hostBg = () =>
    page.evaluate(
      () =>
        (
          document.querySelector(
            '[data-testid="excalidraw-editor-host"]',
          ) as HTMLElement | null
        )?.dataset.canvasBg?.trim().toLowerCase() ?? null,
    );
  const appBg = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--app-bg")
        .trim()
        .toLowerCase(),
    );

  const seen: string[] = [];
  for (const theme of ["light", "dark", "warm"]) {
    await setTheme(page, theme);
    await enterEdit(page);
    const bg = await hostBg();
    expect(bg).toBeTruthy();
    expect(bg).not.toBe("#ff0000");
    seen.push(bg!);

    // 编辑态画布实际渲染（截图含官方暗色 filter）：亮 / 暖 = --app-bg 原值，
    // 暗色 = 预补偿后经 filter 落在 --app-bg。
    const rendered = await dominantCanvasColor(
      page,
      ".excalidraw-editor-canvas .excalidraw canvas.interactive",
    );
    // 暗色经官方 invert(93%) hue-rotate(180deg) 后落在 --app-bg；8bit 量化下
    // 允许 ±1/通道（预补偿已按实测矩阵取最优整数）。
    const target = await normColor(page, await appBg());
    expect(colorDistance(rendered, target)).toBeLessThanOrEqual(1);

    await page.getByTestId("excalidraw-exit-edit").click();
    await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
    await page.waitForTimeout(500);
  }

  expect(new Set(seen).size).toBe(3);
});

test("暖色编辑态官方 UI 跟随：岛屿 / 工具按钮取暖色 surface，不再纯白（A-1.2）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(
      JSON.stringify(SCENE),
    )};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/theme.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  const uiBg = () =>
    page.evaluate(() => {
      const scope = document.querySelector(
        ".excalidraw-editor-canvas .excalidraw",
      ) as HTMLElement | null;
      if (!scope) return null;
      const island = scope.querySelector(".Island") as HTMLElement | null;
      const tool = scope.querySelector(
        ".ToolIcon_type_button",
      ) as HTMLElement | null;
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

  await setTheme(page, "warm");
  await enterEdit(page);
  const warm = await uiBg();
  expect(warm).not.toBeNull();
  expect(await normColor(page, warm!.island!)).toBe(
    await normColor(page, warm!.surface),
  );
  expect(await normColor(page, warm!.tool!)).toBe(
    await normColor(page, warm!.bg),
  );
  expect(warm!.island).not.toBe("rgb(255, 255, 255)");
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await page.waitForTimeout(500);

  // 亮 / 暗不回归：亮色岛屿纯白，暗色岛屿暗色。
  await setTheme(page, "light");
  await enterEdit(page);
  const light = await uiBg();
  expect(light!.island).toBe("rgb(255, 255, 255)");
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
  await page.waitForTimeout(500);

  await setTheme(page, "dark");
  await enterEdit(page);
  const dark = await uiBg();
  expect(dark!.island).toBe("rgb(35, 35, 41)");
  await page.getByTestId("excalidraw-exit-edit").click();
  await expect(page.getByTestId("excalidraw-editor-host")).toHaveCount(0);
});

test("只读预览背景：暗色经官方反转后落在 --app-bg，亮 / 暖不回归（A-1.3 A-1.4）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(
      JSON.stringify(SCENE),
    )};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/theme.excalidraw");
  await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
    timeout: 15000,
  });

  const appBg = () =>
    page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--app-bg")
        .trim()
        .toLowerCase(),
    );

  for (const theme of ["light", "warm", "dark"]) {
    await setTheme(page, theme);
    await expect(page.locator(".excalidraw canvas").first()).toBeVisible({
      timeout: 15000,
    });
    await page.waitForTimeout(900);
    const rendered = await dominantCanvasColor(
      page,
      ".excalidraw-readonly-canvas canvas",
    );
    const target = await normColor(page, await appBg());
    expect(colorDistance(rendered, target)).toBeLessThanOrEqual(1);
    expect(rendered).not.toBe("#ff0000");
  }
});
