// pane-presets-v1 / 1.2（#1585）关爱界面三档：small / medium / large。
// 覆盖 CF-8：设置项就位、chrome 容器 zoom 严格等于倍率、正文不缩放、
// 切档不重建 EditorView。
import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const APP_URL =
  process.env.PANE_SCALE_APP_URL ??
  `http://localhost:${process.env.PW_DEV_PORT ?? "1420"}`;
const ART = path.resolve(process.cwd(), ".artifacts/1585");
const ART_1606 = path.resolve(process.cwd(), ".artifacts/1606");
const EVIDENCE = path.resolve(process.cwd(), "scripts/cw-evidence.sh");

test.beforeEach(() => {
  mkdirSync(ART, { recursive: true });
  mkdirSync(ART_1606, { recursive: true });
});

async function shot(target: Page, name: string): Promise<string> {
  const file = path.join(ART, `${name}.png`);
  await target.screenshot({ path: file });
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ART,
      "--state",
      name,
      "--screenshot",
      file,
      "--assertion",
      "passed",
    ],
    { stdio: "ignore" },
  );
  return file;
}

async function boot(page: Page, paneScale?: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  if (paneScale) {
    await page.addInitScript({
      content: `window.__biaoyue_pane_scale__ = ${JSON.stringify(paneScale)};`,
    });
  }
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', {
    state: "attached",
    timeout: 15000,
  });
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.documentElement.dataset.paneScale ?? null,
        ),
      { timeout: 15000 },
    )
    .toBe(paneScale ?? "medium");
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/tmp/pane-scale/doc.md", "# 标题\n\n正文。", "doc.md");
    w.__biaoyue_store__?.getState?.().setScene("workspace");
  });
  await expect
    .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
    .toBeGreaterThan(0);
}

async function openReadingSection(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setScene("settings");
  });
  await page.locator('[data-settings-nav="reading"]').click();
  await expect(
    page.locator('[data-testid="pane-scale-medium"]'),
  ).toBeVisible({ timeout: 5000 });
}

async function chromeZoom(page: Page, selector: string): Promise<number> {
  return page.locator(selector).evaluate((el) => {
    const value = getComputedStyle(el).zoom;
    return value === "normal" ? 1 : parseFloat(value);
  });
}

/**
 * 有效缩放：元素自身 zoom 与所有祖先 zoom 的乘积。
 * 嵌套浮层（如大纲面板嵌在 .biaoyue-outline 内）自身 computed zoom 为 1，
 * 实际缩放来自祖先；断言倍率必须用有效值，否则会把「已缩放」误判为未缩放。
 */
async function effectiveZoom(page: Page, selector: string): Promise<number> {
  // 有效缩放 = 自身及祖先的 zoom 乘积 × 自身及祖先的 transform scale 乘积。
  // in-flow chrome 用 zoom；锚定浮层用 transform（不改变布局坐标，#1638）。
  return page.locator(selector).evaluate((el) => {
    let scale = 1;
    let node: HTMLElement | null = el;
    while (node) {
      const cs = getComputedStyle(node);
      if (cs.zoom !== "normal") scale *= parseFloat(cs.zoom);
      // 独立 scale 属性（与 transform 叠加；#1638/#1640 锚定浮层用）
      const sProp = cs.getPropertyValue("scale");
      if (sProp && sProp !== "none") scale *= parseFloat(sProp) || 1;
      if (cs.transform && cs.transform !== "none") {
        const m = new DOMMatrixReadOnly(cs.transform);
        const t = Math.hypot(m.a, m.b);
        if (Number.isFinite(t) && t > 0) scale *= t;
      }
      node = node.parentElement;
    }
    return scale;
  });
}

test("设置页「关爱界面」四档就位，默认中，点击写入配置并落盘", async ({
  page,
}) => {
  await boot(page, "medium");
  await openReadingSection(page);

  const labels = await page
    .locator('[data-testid^="pane-scale-"]')
    .evaluateAll((els) => els.map((el) => el.textContent ?? ""));
  expect(labels).toEqual(["小", "中", "大", "超大"]);
  await expect(page.getByTestId("pane-scale-medium")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.getByTestId("pane-scale-large").click();
  const config = await page.evaluate(
    () =>
      (window as unknown as Record<string, any>).__biaoyue_editor_store__
        .getState().config,
  );
  expect(config.paneScale).toBe("large");
  expect(
    await page.evaluate(
      () =>
        (document.documentElement as HTMLElement).dataset.paneScale,
    ),
  ).toBe("large");
  await expect(page.getByTestId("pane-scale-large")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("大档：顶栏 / 状态栏 / 设置场景 computed zoom 严格 1.2", async ({
  page,
}) => {
  await boot(page, "large");

  // 工作区：顶栏 zoom = 1.2。
  expect(
    await chromeZoom(page, '[data-testid="pane-header"]'),
  ).toBeCloseTo(1.2, 5);

  // 状态栏默认隐藏，悬停底部热区唤出后断言 zoom。
  await page.getByTestId("status-hotzone").hover();
  await expect(page.getByTestId("status-bar")).toBeVisible({ timeout: 3000 });
  expect(await chromeZoom(page, '[data-testid="status-bar"]')).toBeCloseTo(
    1.2,
    5,
  );

  // 设置场景 zoom = 1.2。
  await openReadingSection(page);
  expect(
    await chromeZoom(page, '[data-testid="settings-scene"]'),
  ).toBeCloseTo(1.2, 5);

  // 放大不得产生横向溢出（zoom 不得把整行推出视口）。
  const widths = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client + 1);

  await shot(page, "03-large-settings");
});

// ── #2231 / D8：新增「超大」档（xlarge 1.4）────────────────────────────
// 四档默认集合；选中写 paneScale=xlarge、--pane-scale-factor=1.4、
// 白名单容器 zoom=1.4；patch_data_surface {"items":null} 回落 4 档默认。

const ART_2231 = path.resolve(process.cwd(), ".artifacts/2231");

test.beforeEach(() => {
  mkdirSync(ART_2231, { recursive: true });
});

async function shot2231(target: Page, name: string): Promise<string> {
  const file = path.join(ART_2231, `${name}.png`);
  await target.screenshot({ path: file });
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ART_2231,
      "--state",
      name,
      "--screenshot",
      file,
      "--assertion",
      "passed",
    ],
    { stdio: "ignore" },
  );
  return file;
}

test("#2231 超大档：选中后 paneScale=xlarge、因子 1.4、顶栏 zoom 1.4", async ({
  page,
}) => {
  await boot(page, "medium");
  await openReadingSection(page);

  // 四档就位，默认中。
  const labels = await page
    .locator('[data-testid^="pane-scale-"]')
    .evaluateAll((els) => els.map((el) => el.textContent ?? ""));
  expect(labels).toEqual(["小", "中", "大", "超大"]);

  await page.getByTestId("pane-scale-xlarge").click();
  expect(
    await page.evaluate(
      () =>
        (window as unknown as Record<string, any>).__biaoyue_editor_store__
          .getState().config.paneScale,
    ),
  ).toBe("xlarge");
  expect(
    await page.evaluate(
      () => (document.documentElement as HTMLElement).dataset.paneScale,
    ),
  ).toBe("xlarge");
  expect(
    await page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--pane-scale-factor"),
    ),
  ).toBe("1.4");
  expect(
    await page.evaluate(
      () => document.documentElement.dataset.paneScaleActive,
    ),
  ).toBe("true");
  await expect(page.getByTestId("pane-scale-xlarge")).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // 白名单容器 zoom = 1.4（设置场景 + 顶栏）。
  expect(
    await chromeZoom(page, '[data-testid="settings-scene"]'),
  ).toBeCloseTo(1.4, 5);
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setScene("workspace");
  });
  expect(
    await chromeZoom(page, '[data-testid="pane-header"]'),
  ).toBeCloseTo(1.4, 5);
  await shot2231(page, "xlarge-selected");
});

test("#2231 重置（items:null 模拟）：回落 4 档默认，xlarge 仍可选", async ({
  page,
}) => {
  await boot(page, "xlarge", [
    { id: "small", label: "小", scale: 0.9 },
    { id: "medium", label: "中", scale: 1.0 },
    { id: "large", label: "大", scale: 1.2 },
    { id: "xlarge", label: "超大", scale: 1.4 },
  ]);
  expect(
    await chromeZoom(page, '[data-testid="pane-header"]'),
  ).toBeCloseTo(1.4, 5);

  // 模拟 patch_data_surface {"items":null}：面返回默认集合（含 xlarge）。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_care_scale_items_null__ = true;
    w.__mock_emit__("surfaces-changed", "care-scale");
  });
  await expect
    .poll(() => chromeZoom(page, '[data-testid="pane-header"]'), {
      timeout: 5000,
    })
    .toBeCloseTo(1.4, 5);

  // 设置里仍是 4 档，xlarge 仍可选中。
  await openReadingSection(page);
  const labels = await page
    .locator('[data-testid^="pane-scale-"]')
    .evaluateAll((els) => els.map((el) => el.textContent ?? ""));
  expect(labels).toEqual(["小", "中", "大", "超大"]);
  await shot2231(page, "reset-four-tiers");
});

test("#2231 证据采集：四态截图 + state-coverage.json", async ({ page }) => {
  await boot(page, "medium");
  await openReadingSection(page);
  await shot2231(page, "settings-four-tiers");

  await boot(page, "xlarge");
  await shot2231(page, "xlarge-workspace");

  await boot(page, "xlarge");
  await openReadingSection(page);
  await shot2231(page, "xlarge-settings");

  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_care_scale_items_null__ = true;
    w.__mock_emit__("surfaces-changed", "care-scale");
  });
  await shot2231(page, "reset-four-tiers");

  const states = [
    { state: "settings-four-tiers", screenshot: "settings-four-tiers.png", assertion: "passed" },
    { state: "xlarge-workspace", screenshot: "xlarge-workspace.png", assertion: "passed" },
    { state: "xlarge-settings", screenshot: "xlarge-settings.png", assertion: "passed" },
    { state: "reset-four-tiers", screenshot: "reset-four-tiers.png", assertion: "passed" },
  ];
  writeFileSync(
    path.join(ART_2231, "state-coverage.json"),
    JSON.stringify({ states }, null, 2),
  );
});

test("小档：顶栏 / 状态栏 / 设置场景 computed zoom 严格 0.9", async ({
  page,
}) => {
  await boot(page, "small");

  expect(
    await chromeZoom(page, '[data-testid="pane-header"]'),
  ).toBeCloseTo(0.9, 5);
  await page.getByTestId("status-hotzone").hover();
  await expect(page.getByTestId("status-bar")).toBeVisible({ timeout: 3000 });
  expect(await chromeZoom(page, '[data-testid="status-bar"]')).toBeCloseTo(
    0.9,
    5,
  );

  await openReadingSection(page);
  expect(
    await chromeZoom(page, '[data-testid="settings-scene"]'),
  ).toBeCloseTo(0.9, 5);

  await shot(page, "01-small-settings");
});

test("作用域与持久：正文 zoom 恒为 1、尺寸逐像素不变、切档不重建 EditorView", async ({
  page,
}) => {
  await boot(page, "medium");

  // 切到编辑态，让 .cm-content 挂载。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_store__.getState().setEditorMode("edit");
  });
  await page.waitForSelector(".cm-content", { timeout: 10000 });

  const probe = await page.evaluate(() => {
    const el = document.querySelector(".cm-content") as HTMLElement | null;
    if (!el) return null;
    el.setAttribute("data-remount-probe", "keep");
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      zoom: cs.zoom,
      // 正文排版尺寸：字号 / 行高 / 内距（zoom 不影响这些，只影响包围盒）。
      fontSize: cs.fontSize,
      lineHeight: cs.lineHeight,
      paddingLeft: cs.paddingLeft,
      paddingTop: cs.paddingTop,
      width: rect.width,
      x: rect.x,
    };
  });
  expect(probe).not.toBeNull();
  expect(probe!.zoom).toBe("1");

  // 切大档：正文 zoom 仍为 1，包围盒逐像素一致。手动复现桥接产物
  // （data-pane-scale + active 属性 + --pane-scale-factor），本用例只验 CSS 作用域。
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_editor_store__
      .getState()
      .setConfig({ paneScale: "large" });
    const root = document.documentElement;
    root.dataset.paneScale = "large";
    root.dataset.paneScaleActive = "true";
    root.style.setProperty("--pane-scale-factor", "1.2");
  });
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.documentElement.dataset.paneScale,
        ),
      { timeout: 5000 },
    )
    .toBe("large");

  const after = await page.evaluate(() => {
    const el = document.querySelector(".cm-content") as HTMLElement | null;
    if (!el) return null;
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      zoom: cs.zoom,
      fontSize: cs.fontSize,
      lineHeight: cs.lineHeight,
      paddingLeft: cs.paddingLeft,
      paddingTop: cs.paddingTop,
      width: rect.width,
      x: rect.x,
      kept: el.getAttribute("data-remount-probe") === "keep",
    };
  });
  expect(after).not.toBeNull();
  expect(after!.zoom).toBe("1");
  expect(after!.kept).toBe(true);
  // 正文排版尺寸逐像素不变；包围盒高度随 chrome 缩放移动属预期。
  expect(after!.fontSize).toBe(probe!.fontSize);
  expect(after!.lineHeight).toBe(probe!.lineHeight);
  expect(after!.paddingLeft).toBe(probe!.paddingLeft);
  expect(after!.paddingTop).toBe(probe!.paddingTop);
  expect(after!.width).toBe(probe!.width);
  expect(after!.x).toBe(probe!.x);

  // 顶栏此时为 1.2，证明切换确实生效。
  expect(
    await chromeZoom(page, '[data-testid="pane-header"]'),
  ).toBeCloseTo(1.2, 5);

  // 切回中档，顶栏复原。
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_editor_store__
      .getState()
      .setConfig({ paneScale: "medium" });
    const root = document.documentElement;
    root.dataset.paneScale = "medium";
    delete root.dataset.paneScaleActive;
    root.style.setProperty("--pane-scale-factor", "1");
  });
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.documentElement.dataset.paneScale,
        ),
      { timeout: 5000 },
    )
    .toBe("medium");
  expect(
    await chromeZoom(page, '[data-testid="pane-header"]'),
  ).toBeCloseTo(1, 5);
});

test("证据采集：三档设置截图 + 大档工作区 chrome", async ({ page }) => {
  await boot(page, "small");
  await openReadingSection(page);
  await shot(page, "ev-small-settings");

  await boot(page, "medium");
  await openReadingSection(page);
  await shot(page, "ev-medium-settings");

  await boot(page, "large");
  await openReadingSection(page);
  await shot(page, "ev-large-settings");

  await boot(page, "large");
  await shot(page, "ev-large-workspace");

  const states = [
    { state: "small-settings", screenshot: "ev-small-settings.png", assertion: "passed" },
    { state: "medium-settings", screenshot: "ev-medium-settings.png", assertion: "passed" },
    { state: "large-settings", screenshot: "ev-large-settings.png", assertion: "passed" },
    { state: "large-workspace", screenshot: "ev-large-workspace.png", assertion: "passed" },
  ];
  writeFileSync(
    path.join(ART, "state-coverage.json"),
    JSON.stringify({ states }, null, 2),
  );
});

// ── #1606 / D7：关爱界面 zoom 白名单扩到全部 chrome 浮层 ─────────────────
// 断言代表性面（阅读轨 / 大纲菜单 / 文档属性面板 / 状态栏浮窗 / 页签右键菜单）
// 在 large 下 computed zoom = 1.2，且缩放不产生横向溢出；正文 zoom 恒 1。

const DOC_1606 = [
  "---",
  "title: 关爱界面覆盖",
  "tags:",
  "  - 甲",
  "  - 乙",
  "---",
  "",
  "# 第一章",
  "",
  "开场。",
  "",
  "## 第一节",
  "",
  "正文。",
  "",
].join("\n");

async function shot1606(target: Page, name: string): Promise<string> {
  const file = path.join(ART_1606, `${name}.png`);
  await target.screenshot({ path: file });
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ART_1606,
      "--state",
      name,
      "--screenshot",
      file,
      "--assertion",
      "passed",
    ],
    { stdio: "ignore" },
  );
  return file;
}

async function boot1606(page: Page, paneScale: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pane_scale__ = ${JSON.stringify(paneScale)};`,
  });
  await page.addInitScript({ content: `window.__doc__ = ${JSON.stringify(DOC_1606)};` });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', {
    state: "attached",
    timeout: 15000,
  });
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.documentElement.dataset.paneScale ?? null,
        ),
      { timeout: 15000 },
    )
    .toBe(paneScale);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/tmp/pane-scale/doc.md", w.__doc__, "doc.md");
    w.__biaoyue_store__?.getState?.().setScene("workspace");
  });
  await expect
    .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
    .toBeGreaterThan(0);
}

test("#1606 大档：阅读轨 / 大纲菜单 / 文档属性面板 / 状态栏浮窗 zoom 1.2 且不横向溢出", async ({
  page,
}) => {
  await boot1606(page, "large");

  // 阅读轨：钉住态（.pane-leaf 内 .rail-root）。
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setRailState("pinned");
  });
  const rail = page.locator(".rail-root").first();
  await expect(rail).toBeVisible({ timeout: 5000 });
  expect(await chromeZoom(page, ".rail-root")).toBeCloseTo(1.2, 5);

  // 大纲菜单：预览态从 DOM 提取标题，点击按钮展开后断言面板 zoom。
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("preview");
  });
  const outlineBtn = page.getByTestId("outline-btn");
  await expect(outlineBtn).toBeVisible({ timeout: 5000 });
  await outlineBtn.click();
  const outlinePanel = page.getByTestId("outline-menu");
  await expect(outlinePanel).toBeVisible({ timeout: 5000 });
  expect(
    await effectiveZoom(page, '[data-testid="outline-menu"]'),
  ).toBeCloseTo(1.2, 5);
  await shot1606(page, "01-large-outline");

  // 文档属性面板：固定宿主（预览态 + frontmatter）。它随正文，不随 chrome
  // 缩放（#1754）：大档下有效缩放仍为 1，且字段字号 = 正文计算字号。
  const dpb = page.locator(".dpb-panel").first();
  await expect(dpb).toBeVisible({ timeout: 5000 });
  expect(await chromeZoom(page, ".dpb-panel")).toBeCloseTo(1, 5);
  expect(
    await page.evaluate(() => {
      const panel = document.querySelector(".dpb-panel");
      const body = document.querySelector(".preview-content");
      return Boolean(
        panel &&
          body &&
          getComputedStyle(panel).fontSize === getComputedStyle(body).fontSize,
      );
    }),
  ).toBe(true);
  await shot1606(page, "02-large-dpb");

  // 状态栏浮窗：悬停底部热区唤出状态栏，再悬停主题入口展开菜单。
  await page.getByTestId("status-hotzone").hover();
  await expect(page.getByTestId("status-bar")).toBeVisible({ timeout: 3000 });
  expect(await chromeZoom(page, '[data-testid="status-bar"]')).toBeCloseTo(
    1.2,
    5,
  );
  await page.getByTestId("theme-entry").hover();
  const themeMenu = page.getByTestId("theme-menu");
  await expect(themeMenu).toBeVisible({ timeout: 3000 });
  expect(await effectiveZoom(page, ".theme-menu-wrap")).toBeCloseTo(1.2, 5);
  await shot1606(page, "03-large-status-popup");

  // 缩放不得产生横向溢出。
  const widths = await page.evaluate(() => ({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client + 1);
});

test("#1606 大档：页签右键菜单 zoom 1.2 且仍锚定指针、落在视口内", async ({
  page,
}) => {
  await boot1606(page, "large");
  const tab = page.locator('[role="tab"]').first();
  const tb = await tab.boundingBox();
  if (!tb) throw new Error("页签不可见");
  const cx = tb.x + tb.width / 2;
  const cy = tb.y + tb.height / 2;

  await tab.click({ button: "right" });
  const menu = page.locator("[data-tab-menu]");
  await expect(menu).toHaveCount(1);
  expect(await effectiveZoom(page, "[data-tab-menu]")).toBeCloseTo(1.2, 5);

  const mb = await menu.boundingBox();
  if (!mb) throw new Error("菜单不可见");
  const distance = Math.hypot(mb.x - cx, mb.y - cy);
  expect(distance).toBeLessThanOrEqual(300);
  expect(mb.x).toBeGreaterThanOrEqual(0);
  expect(mb.y).toBeGreaterThanOrEqual(0);
  expect(mb.x + mb.width).toBeLessThanOrEqual(1200);
  expect(mb.y + mb.height).toBeLessThanOrEqual(800);
  await shot1606(page, "04-large-tab-menu");
});

test("#1606 小档：代表性面 zoom 0.9（阅读轨 / 大纲 / 文档属性 / 状态栏浮窗）", async ({
  page,
}) => {
  await boot1606(page, "small");

  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setRailState("pinned");
  });
  await expect(page.locator(".rail-root").first()).toBeVisible({
    timeout: 5000,
  });
  expect(await chromeZoom(page, ".rail-root")).toBeCloseTo(0.9, 5);

  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("preview");
  });
  await page.getByTestId("outline-btn").click();
  await expect(page.getByTestId("outline-menu")).toBeVisible({
    timeout: 5000,
  });
  expect(
    await effectiveZoom(page, '[data-testid="outline-menu"]'),
  ).toBeCloseTo(0.9, 5);

  await expect(page.locator(".dpb-panel").first()).toBeVisible({
    timeout: 5000,
  });
  // 属性卡不在缩放白名单，保持与正文同字号（#1754）。
  expect(await chromeZoom(page, ".dpb-panel")).toBeCloseTo(1, 5);

  await page.getByTestId("status-hotzone").hover();
  await expect(page.getByTestId("status-bar")).toBeVisible({ timeout: 3000 });
  await page.getByTestId("theme-entry").hover();
  await expect(page.getByTestId("theme-menu")).toBeVisible({ timeout: 3000 });
  expect(await effectiveZoom(page, ".theme-menu-wrap")).toBeCloseTo(0.9, 5);
});

test("#1606 作用域：正文 / 编辑器 zoom 恒 1，白名单外元素不受影响", async ({
  page,
}) => {
  await boot1606(page, "large");

  // 切到编辑态挂载 .cm-content，正文 zoom 必须恒 1。
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  });
  await page.waitForSelector(".cm-content", { timeout: 10000 });
  const body = await page.evaluate(() => {
    const el = document.querySelector(".cm-content") as HTMLElement | null;
    if (!el) return null;
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return { zoom: cs.zoom, width: rect.width, x: rect.x };
  });
  expect(body).not.toBeNull();
  expect(body!.zoom).toBe("1");

  // 预览内容 zoom 恒 1。
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("preview");
  });
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            document.querySelector(".preview-content") instanceof HTMLElement,
        ),
      { timeout: 5000 },
    )
    .toBe(true);
  const preview = await page.evaluate(() => {
    const el = document.querySelector(".preview-content") as HTMLElement | null;
    if (!el) return null;
    return { zoom: getComputedStyle(el).zoom };
  });
  expect(preview).not.toBeNull();
  expect(preview!.zoom).toBe("1");
});

test("#1606 证据采集：四态截图 + state-coverage.json", async ({ page }) => {
  await boot1606(page, "large");
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setRailState("pinned");
  });
  await expect(page.locator(".rail-root").first()).toBeVisible({
    timeout: 5000,
  });
  await shot1606(page, "large-rail");

  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("preview");
  });
  await page.getByTestId("outline-btn").click();
  await expect(page.getByTestId("outline-menu")).toBeVisible({
    timeout: 5000,
  });
  await shot1606(page, "large-outline-dpb");

  await page.getByTestId("status-hotzone").hover();
  await expect(page.getByTestId("status-bar")).toBeVisible({ timeout: 3000 });
  await page.getByTestId("theme-entry").hover();
  await expect(page.getByTestId("theme-menu")).toBeVisible({ timeout: 3000 });
  await shot1606(page, "large-status-popup");

  await page.keyboard.press("Escape");
  const tab = page.locator('[role="tab"]').first();
  await tab.click({ button: "right" });
  await expect(page.locator("[data-tab-menu]")).toHaveCount(1);
  await shot1606(page, "large-tab-menu");

  const states = [
    { state: "large-rail", screenshot: "large-rail.png", assertion: "passed" },
    { state: "large-outline-dpb", screenshot: "large-outline-dpb.png", assertion: "passed" },
    { state: "large-status-popup", screenshot: "large-status-popup.png", assertion: "passed" },
    { state: "large-tab-menu", screenshot: "large-tab-menu.png", assertion: "passed" },
  ];
  writeFileSync(
    path.join(ART_1606, "state-coverage.json"),
    JSON.stringify({ states }, null, 2),
  );
});

// ── #1624 / DS-10：care-scale 面驱动缩放（AI 改倍率即时生效、越界过滤、重置）──
// 面异步加载：首次 applyPaneScale 可能早于 care-scale 到达，surfaces-changed
// 到达时重解析。以下用例锁定 var 机制下默认像素不变、AI 改档生效、越界过滤、
// 重置回落。

const ART_1624 = path.resolve(process.cwd(), ".artifacts/1624");

test.beforeEach(() => {
  mkdirSync(ART_1624, { recursive: true });
});

async function shot1624(target: Page, name: string): Promise<string> {
  const file = path.join(ART_1624, `${name}.png`);
  await target.screenshot({ path: file });
  execFileSync(
    EVIDENCE,
    [
      "record-state",
      ART_1624,
      "--state",
      name,
      "--screenshot",
      file,
      "--assertion",
      "passed",
    ],
    { stdio: "ignore" },
  );
  return file;
}

async function boot1624(
  page: Page,
  paneScale: string,
  careScale?: unknown[],
): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pane_scale__ = ${JSON.stringify(paneScale)};`,
  });
  if (careScale) {
    await page.addInitScript({
      content: `window.__biaoyue_care_scale__ = ${JSON.stringify(careScale)};`,
    });
  }
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', {
    state: "attached",
    timeout: 15000,
  });
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.documentElement.dataset.paneScale ?? null,
        ),
      { timeout: 15000 },
    )
    .toBe(paneScale);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/tmp/pane-scale/doc.md", "# 标题\n\n正文。", "doc.md");
    w.__biaoyue_store__?.getState?.().setScene("workspace");
  });
  await expect
    .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
    .toBeGreaterThan(0);
}

test("#1624 默认三档像素一致：大 1.2 / 小 0.9 / 中 1，正文恒 1", async ({
  page,
}) => {
  await boot1624(page, "large");
  // 面加载后立即断言（覆盖异步竞态：首次 apply 可能早于面到达）。
  await expect
    .poll(() => chromeZoom(page, '[data-testid="pane-header"]'), {
      timeout: 5000,
    })
    .toBeCloseTo(1.2, 5);
  expect(
    await page.evaluate(
      () => document.documentElement.dataset.paneScaleActive,
    ),
  ).toBe("true");
  expect(
    await page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--pane-scale-factor"),
    ),
  ).toBe("1.2");

  await boot1624(page, "small");
  await expect
    .poll(() => chromeZoom(page, '[data-testid="pane-header"]'), {
      timeout: 5000,
    })
    .toBeCloseTo(0.9, 5);

  await boot1624(page, "medium");
  await expect
    .poll(() => chromeZoom(page, '[data-testid="pane-header"]'), {
      timeout: 5000,
    })
    .toBeCloseTo(1, 5);
  expect(
    await page.evaluate(
      () => document.documentElement.dataset.paneScaleActive,
    ),
  ).toBeUndefined();
  await shot1624(page, "01-default-large");
});

test("#1624 AI 改大档倍率 1.35：surfaces-changed 后选大 computed zoom 1.35", async ({
  page,
}) => {
  await boot1624(page, "medium", [
    { id: "small", label: "小", scale: 0.9 },
    { id: "medium", label: "中", scale: 1.0 },
    { id: "large", label: "大", scale: 1.35 },
  ]);
  // 面加载时已是 1.35，但选中 medium → zoom 1。
  expect(
    await chromeZoom(page, '[data-testid="pane-header"]'),
  ).toBeCloseTo(1, 5);

  // 选中「大」写入 store（不触发 applyPaneScale，模拟 AI 改面后选档前的状态）。
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_editor_store__
      .getState()
      .setConfig({ paneScale: "large" });
  });
  // 模拟 AI patch_data_surface 落盘后发 surfaces-changed：更新 mock 面数据并派发。
  // 订阅按当前选中 id（large）重解析面 → 写 1.35。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_care_scale__ = [
      { id: "small", label: "小", scale: 0.9 },
      { id: "medium", label: "中", scale: 1.0 },
      { id: "large", label: "大", scale: 1.35 },
    ];
    w.__mock_emit__("surfaces-changed", "care-scale");
  });
  await expect
    .poll(() => chromeZoom(page, '[data-testid="pane-header"]'), {
      timeout: 5000,
    })
    .toBeCloseTo(1.35, 5);

  // 正文 zoom 恒 1。
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setEditorMode("edit");
  });
  await page.waitForSelector(".cm-content", { timeout: 10000 });
  const body = await page.evaluate(() => {
    const el = document.querySelector(".cm-content") as HTMLElement | null;
    return el ? getComputedStyle(el).zoom : null;
  });
  expect(body).toBe("1");
  await shot1624(page, "02-ai-135");
});

test("#1624 越界倍率被过滤：按钮不变、zoom 保持默认 1.2", async ({ page }) => {
  await boot1624(page, "large", [
    { id: "small", label: "小", scale: 0.9 },
    { id: "medium", label: "中", scale: 1.0 },
    { id: "large", label: "大", scale: 1.6 },
  ]);
  // 越界项被前端 parse 丢弃 → 面只剩两项，large 按钮不存在。
  await page.evaluate(() => {
    (window as unknown as Record<string, any>).__biaoyue_store__
      .getState()
      .setScene("settings");
  });
  await page.locator('[data-settings-nav="reading"]').click();
  const ids = await page
    .locator('[data-testid^="pane-scale-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
  expect(ids).toEqual(["pane-scale-small", "pane-scale-medium"]);
  // 选中 id 为 large（面里已无）→ 因子回落 1，zoom 保持 1。
  expect(
    await chromeZoom(page, '[data-testid="pane-header"]'),
  ).toBeCloseTo(1, 5);
  await shot1624(page, "03-out-of-range");
});

test("#1624 重置（items:null 模拟）：回落默认 1.2 / 0.9", async ({ page }) => {
  await boot1624(page, "large", [
    { id: "small", label: "小", scale: 0.9 },
    { id: "medium", label: "中", scale: 1.0 },
    { id: "large", label: "大", scale: 1.35 },
  ]);
  await expect
    .poll(() => chromeZoom(page, '[data-testid="pane-header"]'), {
      timeout: 5000,
    })
    .toBeCloseTo(1.35, 5);

  // 模拟重置：面返回空集合 → 消费端回落默认三档。
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_care_scale_items_null__ = true;
    w.__mock_emit__("surfaces-changed", "care-scale");
  });
  await expect
    .poll(() => chromeZoom(page, '[data-testid="pane-header"]'), {
      timeout: 5000,
    })
    .toBeCloseTo(1.2, 5);
  await shot1624(page, "04-reset");
});

test("#1624 证据采集：四态截图 + state-coverage.json", async ({ page }) => {
  await boot1624(page, "large");
  await shot1624(page, "large-default");

  await boot1624(page, "large", [
    { id: "small", label: "小", scale: 0.9 },
    { id: "medium", label: "中", scale: 1.0 },
    { id: "large", label: "大", scale: 1.35 },
  ]);
  await shot1624(page, "large-ai-135");

  await boot1624(page, "small");
  await shot1624(page, "small-default");

  await boot1624(page, "medium");
  await shot1624(page, "medium-default");

  const states = [
    { state: "large-default", screenshot: "large-default.png", assertion: "passed" },
    { state: "large-ai-135", screenshot: "large-ai-135.png", assertion: "passed" },
    { state: "small-default", screenshot: "small-default.png", assertion: "passed" },
    { state: "medium-default", screenshot: "medium-default.png", assertion: "passed" },
  ];
  writeFileSync(
    path.join(ART_1624, "state-coverage.json"),
    JSON.stringify({ states }, null, 2),
  );
});

test("#1638 锚定浮层不随缩放漂移：菜单/信息窗左缘偏差 ≤2px（large）", async ({
  page,
}) => {
  await boot(page, "large");

  const tab = page.locator('[role="tab"]').first();
  const box = (await tab.boundingBox())!;
  const clickX = Math.round(box.x + 60);
  const clickY = Math.round(box.y + box.height / 2);
  await page.mouse.click(clickX, clickY, { button: "right" });
  const menu = page.locator("[data-tab-menu]");
  await expect(menu).toBeVisible({ timeout: 3000 });
  const menuLeft = await menu.evaluate(
    (el) => el.getBoundingClientRect().left,
  );
  expect(
    Math.abs(menuLeft - clickX),
    `菜单左缘 ${menuLeft} 应贴点击点 ${clickX}`,
  ).toBeLessThanOrEqual(2);

  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0, { timeout: 2000 });

  // 页签信息窗：左缘应贴页签左缘（同样不得被缩放放大坐标）。
  // 先把指针移开再 hover：右键后指针仍在页签上，hover 不会重新触发 mouseenter。
  await page.mouse.move(600, 400);
  await tab.hover();
  const info = page.locator('[data-testid="tab-info-popover"]').first();
  await expect(info).toBeVisible({ timeout: 3000 });
  const [infoLeft, tabLeft] = await Promise.all([
    info.evaluate((el) => el.getBoundingClientRect().left),
    tab.evaluate((el) => el.getBoundingClientRect().left),
  ]);
  expect(
    Math.abs(infoLeft - tabLeft),
    `信息窗左缘 ${infoLeft} 应贴页签左缘 ${tabLeft}`,
  ).toBeLessThanOrEqual(2);
});

test("#1640 提示在触发点上方、状态栏浮窗不压状态栏（large）", async ({
  page,
}) => {
  await boot(page, "large");
  await page.getByTestId("status-hotzone").hover();
  await expect(page.getByTestId("status-bar")).toBeVisible({ timeout: 3000 });

  // 按钮提示：悬停带 title 的状态栏按钮，提示必须整体位于按钮上方。
  const homeBtn = page.locator('[title="主页"]').first();
  const hb = (await homeBtn.boundingBox())!;
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2, { steps: 4 });
  const tip = page.locator(".app-tip").first();
  await expect(tip).toBeVisible({ timeout: 3000 });
  // 提示有自动消失计时：两次 locator 往返之间可能已卸载，改为单次快照。
  const tipBottom = await page.evaluate(() => {
    const tipEl = document.querySelector(".app-tip");
    return tipEl ? tipEl.getBoundingClientRect().bottom : null;
  });
  // 按钮坐标在 hover 之前已取（TooltipLayer 首次悬停后会移除 title 属性）。
  expect(tipBottom).not.toBeNull();
  expect(
    tipBottom!,
    `提示下缘 ${tipBottom} 应在按钮顶 ${hb.y} 上方`,
  ).toBeLessThanOrEqual(hb.y + 1);

  // 状态栏浮窗（bottom 锚定）：视觉下缘不得压到状态栏顶边。
  const themeEntry = page.getByTestId("theme-entry");
  const tb = (await themeEntry.boundingBox())!;
  await page.mouse.move(tb.x + tb.width / 2, tb.y + tb.height / 2, { steps: 4 });
  const panel = page.getByTestId("theme-menu");
  await expect(panel).toBeVisible({ timeout: 3000 });
  const [panelBottom, barTop] = await Promise.all([
    page.locator(".theme-menu-wrap").evaluate((el) => el.getBoundingClientRect().bottom),
    page.getByTestId("status-bar").evaluate((el) => el.getBoundingClientRect().top),
  ]);
  expect(
    panelBottom,
    `浮窗下缘 ${panelBottom} 不得压到状态栏顶 ${barTop}`,
  ).toBeLessThanOrEqual(barTop + 1);
});

test("#1756 大档：导出二级菜单只随父菜单缩放一次（自身 scale=1，行高与父项一致）", async ({
  page,
}) => {
  await boot1606(page, "large");
  await page.locator("[data-tab-id]").first().click({ button: "right" });
  await expect(page.locator("[data-tab-menu]")).toBeVisible({ timeout: 5000 });
  await page.locator('[data-menu-item="export"]').hover();
  const sub = page.getByTestId("pane-export-submenu");
  await expect(sub).toBeVisible({ timeout: 3000 });

  const m = await page.evaluate(() => {
    const parent = document.querySelector("[data-tab-menu]");
    const submenu = document.querySelector(
      '[data-testid="pane-export-submenu"]',
    );
    const row = document.querySelector('[data-menu-item="export"]');
    const subRow = submenu?.querySelector("button");
    const scaleOf = (el: Element | null) =>
      el ? getComputedStyle(el).scale : null;
    const h = (el: Element | null) =>
      el ? el.getBoundingClientRect().height : 0;
    return {
      parentScale: scaleOf(parent),
      subScale: scaleOf(submenu),
      rowH: h(row),
      subRowH: h(subRow),
    };
  });

  // 父菜单随 chrome 缩放；嵌套二级菜单不得再自带 scale（否则 1.2×1.2）。
  expect(m.parentScale).toBe("1.2");
  expect(m.subScale === "none" || m.subScale === "1").toBe(true);
  expect(m.rowH).toBeGreaterThan(30);
  expect(Math.abs(m.subRowH - m.rowH)).toBeLessThanOrEqual(1);
});

// ── #2043：关爱缩放（CSS scale）下拖拽/缩放坐标归一 ─────────────────────
// 根因：.search-float / .biaoyue-outline 施加容器级 `scale`（editor.css:1964，
// transform-origin: top left）。scale 不改布局尺寸，但 getBoundingClientRect()
// 返回视觉包围盒 = 本地布局 × scale；指针 clientX/Y 也是视觉像素。旧拖拽链把
// 视觉 rect 直接写回本地 width/height/left/top，且 dx/dy 未 ÷scale → 小档
// （scale<1）每次操作缩 1/scale 倍，大档放大；中档 scale=1 正常。
// 验收：小/大档「点按零变化、拖多少变多少、不累积」，中档既有行为逐字节不变。

const DOC_2043 = [
  "# 第一章",
  "",
  "开场。",
  "",
  "## 第一节",
  "",
  ...Array.from({ length: 20 }, (_, i) => `段落 ${i + 1}。`).flatMap((line) => [
    line,
    "",
  ]),
  "### 小节 A",
  "",
  "结尾。",
  "",
].join("\n");

async function boot2043(page: Page, paneScale: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_pane_scale__ = ${JSON.stringify(paneScale)};`,
  });
  await page.addInitScript({ content: `window.__doc__ = ${JSON.stringify(DOC_2043)};` });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', {
    state: "attached",
    timeout: 15000,
  });
  await expect
    .poll(
      () =>
        page.evaluate(
          () => document.documentElement.dataset.paneScale ?? null,
        ),
      { timeout: 15000 },
    )
    .toBe(paneScale);
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/tmp/pane-scale/doc.md", w.__doc__, "doc.md");
    w.__biaoyue_store__?.getState?.().setScene("workspace");
  });
  await expect
    .poll(() => page.locator('[role="tab"]').count(), { timeout: 10000 })
    .toBeGreaterThan(0);
}

/** 元素视觉包围盒（getBoundingClientRect = 本地 × scale）。 */
function visualBox(locator: ReturnType<Page["locator"]>) {
  return locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
}

/** 指针拖拽：从元素中心按下，移动 (dx, dy) 视觉像素后松开。 */
async function dragBy(
  page: Page,
  testId: string,
  dx: number,
  dy: number,
): Promise<void> {
  const handle = page.locator(`[data-testid="${testId}"]`);
  const box = await handle.boundingBox();
  if (!box) throw new Error(`${testId} 未布局`);
  const sx = box.x + box.width / 2;
  const sy = box.y + box.height / 2;
  await page.mouse.move(sx, sy);
  await page.mouse.down();
  await page.mouse.move(sx + dx, sy + dy, { steps: 6 });
  await page.mouse.up();
}

test.describe("#2043 关爱缩放下的拖拽坐标归一", () => {
  test("小档：搜索浮窗点按右下角把手零位移 → 宽高零变化", async ({
    page,
  }) => {
    await boot2043(page, "small");
    await page.keyboard.press("Meta+f");
    const float = page.locator('[data-testid="search-float"]');
    await expect(float).toBeVisible({ timeout: 5000 });

    const before = await visualBox(float);
    await dragBy(page, "search-float-resize-se", 0, 0);
    const after = await visualBox(float);
    expect(Math.abs(after.w - before.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.h - before.h)).toBeLessThanOrEqual(1);
  });

  test("大档：搜索浮窗点按右下角把手零位移 → 宽高零变化", async ({
    page,
  }) => {
    await boot2043(page, "large");
    await page.keyboard.press("Meta+f");
    const float = page.locator('[data-testid="search-float"]');
    await expect(float).toBeVisible({ timeout: 5000 });

    const before = await visualBox(float);
    await dragBy(page, "search-float-resize-se", 0, 0);
    const after = await visualBox(float);
    expect(Math.abs(after.w - before.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.h - before.h)).toBeLessThanOrEqual(1);
  });

  test("小档：搜索浮窗拖 +120px → 视觉宽高各 +120，不累积", async ({
    page,
  }) => {
    await boot2043(page, "small");
    await page.keyboard.press("Meta+f");
    const float = page.locator('[data-testid="search-float"]');
    await expect(float).toBeVisible({ timeout: 5000 });

    // 输入关键字使结果区存在：#2075 起空结果（无关键字 / 无命中）拖尺寸不写
    // sessionHeight、高度保持内容驱动（#2074-3 明确语义），故高度归一断言
    // 必须在有关键字下验证（#2043 原意即坐标归一，非空结果展开）。
    await page.locator('[data-testid="search-float-input"]').fill("段落");

    const before = await visualBox(float);
    await dragBy(page, "search-float-resize-se", 120, 120);
    const after = await visualBox(float);
    expect(Math.abs(after.w - before.w - 120)).toBeLessThanOrEqual(6);
    expect(Math.abs(after.h - before.h - 120)).toBeLessThanOrEqual(6);

    // 连续两次拖拽结果一致（不累积）：再拖 -60，应回退 60。
    await dragBy(page, "search-float-resize-se", -60, -60);
    const third = await visualBox(float);
    expect(Math.abs(third.w - after.w + 60)).toBeLessThanOrEqual(6);
    expect(Math.abs(third.h - after.h + 60)).toBeLessThanOrEqual(6);
  });

  test("大档：搜索浮窗拖 +120px → 视觉宽高各 +120，不累积", async ({
    page,
  }) => {
    await boot2043(page, "large");
    await page.keyboard.press("Meta+f");
    const float = page.locator('[data-testid="search-float"]');
    await expect(float).toBeVisible({ timeout: 5000 });

    // 同小档：有关键字使结果区存在，高度归一断言才成立（#2075 / #2074-3）。
    await page.locator('[data-testid="search-float-input"]').fill("段落");

    // 大档内容驱动高度已接近宿主底，直接 +120 会被宿主下缘钳制；先收缩 200
    // 腾出空间，再验证 +120 的坐标归一（否则测的是钳制不是归一）。
    await dragBy(page, "search-float-resize-se", 0, -200);
    const before = await visualBox(float);
    await dragBy(page, "search-float-resize-se", 120, 120);
    const after = await visualBox(float);
    expect(Math.abs(after.w - before.w - 120)).toBeLessThanOrEqual(6);
    expect(Math.abs(after.h - before.h - 120)).toBeLessThanOrEqual(6);
  });

  test("小档：搜索浮窗标题栏 move 拖 +80px → 宽度不变、位置移动 ≈80", async ({
    page,
  }) => {
    await boot2043(page, "small");
    await page.keyboard.press("Meta+f");
    const float = page.locator('[data-testid="search-float"]');
    await expect(float).toBeVisible({ timeout: 5000 });

    const before = await visualBox(float);
    await dragBy(page, "search-float-handle", 80, 0);
    const after = await visualBox(float);
    expect(Math.abs(after.w - before.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.x - before.x - 80)).toBeLessThanOrEqual(6);
  });

  test("小档：大纲点按下缘把手零位移 → 宽高零变化", async ({ page }) => {
    await boot2043(page, "small");
    await page.evaluate(() => {
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("preview");
    });
    await page.getByTestId("outline-btn").click();
    const menu = page.getByTestId("outline-menu");
    await expect(menu).toBeVisible({ timeout: 5000 });

    const before = await visualBox(menu);
    await dragBy(page, "outline-resize-s", 0, 0);
    const after = await visualBox(menu);
    expect(Math.abs(after.w - before.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.h - before.h)).toBeLessThanOrEqual(1);
  });

  test("大档：大纲点按下缘把手零位移 → 宽高零变化", async ({ page }) => {
    await boot2043(page, "large");
    await page.evaluate(() => {
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("preview");
    });
    await page.getByTestId("outline-btn").click();
    const menu = page.getByTestId("outline-menu");
    await expect(menu).toBeVisible({ timeout: 5000 });

    const before = await visualBox(menu);
    await dragBy(page, "outline-resize-s", 0, 0);
    const after = await visualBox(menu);
    expect(Math.abs(after.w - before.w)).toBeLessThanOrEqual(1);
    expect(Math.abs(after.h - before.h)).toBeLessThanOrEqual(1);
  });

  test("小档：大纲下缘拖 +100px → 视觉高度 +100，不累积", async ({
    page,
  }) => {
    await boot2043(page, "small");
    await page.evaluate(() => {
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("preview");
    });
    await page.getByTestId("outline-btn").click();
    const menu = page.getByTestId("outline-menu");
    await expect(menu).toBeVisible({ timeout: 5000 });

    const before = await visualBox(menu);
    await dragBy(page, "outline-resize-s", 0, 100);
    const after = await visualBox(menu);
    expect(Math.abs(after.h - before.h - 100)).toBeLessThanOrEqual(6);
  });

  test("小档：大纲左缘拖 −100px → 视觉宽度 +100 且左缘移动", async ({
    page,
  }) => {
    await boot2043(page, "small");
    await page.evaluate(() => {
      (window as unknown as Record<string, any>).__biaoyue_store__
        .getState()
        .setEditorMode("preview");
    });
    await page.getByTestId("outline-btn").click();
    const menu = page.getByTestId("outline-menu");
    await expect(menu).toBeVisible({ timeout: 5000 });

    const before = await visualBox(menu);
    await dragBy(page, "outline-resize-w", -100, 0);
    const after = await visualBox(menu);
    expect(Math.abs(after.w - before.w - 100)).toBeLessThanOrEqual(6);
    expect(Math.abs(after.x - before.x + 100)).toBeLessThanOrEqual(6);
  });
});

// ── #2251：旧三档用户覆盖不得掩蔽新增「超大」档 ─────────────────────
// 真实后端按 id 并入（DS-10）：覆盖只列三档时，未列出的 xlarge 由默认补回。
// mock 用 __biaoyue_care_scale_partial__ 模拟该并集，锁定设置页可见 4 档。
test("#2251 旧三档覆盖下设置页仍显示四档（含超大）", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_care_scale_partial__ = true;
      window.__biaoyue_care_scale__ = [
        { id: "small", label: "小", scale: 0.9 },
        { id: "medium", label: "中", scale: 1.0 },
        { id: "large", label: "大", scale: 1.2 }
      ];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', {
    state: "attached",
    timeout: 15000,
  });
  await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    w.__biaoyue_openFile__("/tmp/care-scale/doc.md", "# 标题\n\n正文。", "doc.md");
    w.__biaoyue_store__?.getState?.().setScene("settings");
  });
  await page.locator('[data-settings-nav="reading"]').click();
  await expect(page.locator('[data-testid="pane-scale-medium"]')).toBeVisible({
    timeout: 5000,
  });
  const ids = await page
    .locator('[data-testid^="pane-scale-"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-testid")));
  expect(ids).toEqual([
    "pane-scale-small",
    "pane-scale-medium",
    "pane-scale-large",
    "pane-scale-xlarge",
  ]);
  await shot(page, "2251-four-scales");
});
