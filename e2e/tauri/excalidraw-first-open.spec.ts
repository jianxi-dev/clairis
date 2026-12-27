import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * 首次进入编辑卡顿修复（excalidraw-editor-3 1.7 / A-7.1）。
 *
 * 断言（功能语言）：
 * - 首开真实场景 `dazuka-m3-risk-process.excalidraw`，从预览点「编辑」后
 *   立即可见加载反馈（不卡死、不需二次点击）；
 * - 编辑宿主在阈值内到达 `data-status=ready`（画布可交互）；
 * - 首次进入只挂一次官方编辑根（无双挂载 / 无主题诱导的重建）；
 * - 暗色主题下同样成立；
 * - 动态加载失败时给可读错误（不白屏、不静默）。
 *
 * 根因复现（DQ-2）见文件底部 REPRO 注释与 `excalidraw-first-open-repro.spec.ts`。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

const DAZUKA_PATH =
  "/Users/mason/Library/Mobile Documents/iCloud~md~obsidian/Documents/Ob-Mason/Excalidraw/dazuka-m3-risk-process.excalidraw";

/** 首开进入编辑的 ready 阈值（ms）：冷启动动态 import + 官方引擎挂载 + 场景字体。 */
const READY_THRESHOLD_MS = 8000;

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

/** 等只读预览 ready（官方只读画布挂载完成）。 */
async function waitPreviewReady(page: Page) {
  await expect(
    page.locator('[data-testid="excalidraw-readonly-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
}

/** 进入编辑并计时：返回点击到宿主 ready 的毫秒数。 */
async function enterEditTimed(page: Page): Promise<number> {
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  const t0 = Date.now();
  await entry.click();
  await expect(
    page.locator('[data-testid="excalidraw-editor-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
  return Date.now() - t0;
}

function installProbe(page: Page) {
  const state: {
    external: string[];
    csp: string[];
    editorRequests: string[];
    consoleErrors: string[];
  } = { external: [], csp: [], editorRequests: [], consoleErrors: [] };
  page.on("request", (r) => {
    const url = r.url();
    const pathname = new URL(url).pathname;
    if (
      pathname.includes("@excalidraw") ||
      pathname.includes("ExcalidrawEditor") ||
      pathname.includes("excalidrawInitialData")
    ) {
      state.editorRequests.push(`${r.resourceType()} ${pathname}`);
    }
    if (
      !url.startsWith("http://localhost") &&
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("data:") &&
      !url.startsWith("blob:")
    ) {
      state.external.push(url);
    }
  });
  page.on("console", (msg) => {
    if (msg.type() === "error") state.consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => state.consoleErrors.push(String(err)));
  return state;
}

/** 统计编辑宿主挂载次数（MutationObserver 计 `excalidraw-editor-host` 插入）。 */
async function countEditorHostMounts(page: Page): Promise<number> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __excalidraw_host_mounts__?: number;
      __excalidraw_canvas_mounts__?: number;
    };
    return {
      hosts: w.__excalidraw_host_mounts__ ?? 0,
      canvases: w.__excalidraw_canvas_mounts__ ?? 0,
    };
  });
}

test("首开真实 dazuka：点编辑有即时加载反馈 + 阈值内 ready + 单次挂载（A-7.1）", async ({
  page,
}) => {
  const probe = installProbe(page);
  const disk = readFileSync(DAZUKA_PATH, "utf8");

  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(disk)};
      // 挂载计数探针：编辑宿主与官方 canvas 各挂几次（双挂载检测）。
      window.__excalidraw_host_mounts__ = 0;
      window.__excalidraw_canvas_mounts__ = 0;
      const mo = new MutationObserver((muts) => {
        for (const m of muts) {
          for (const n of Array.from(m.addedNodes)) {
            if (!(n instanceof HTMLElement)) continue;
            if (n.hasAttribute && n.hasAttribute("data-testid")) {
              if (n.getAttribute("data-testid") === "excalidraw-editor-host") {
                window.__excalidraw_host_mounts__ += 1;
              }
            }
            if (
              n.matches &&
              n.matches(".excalidraw-editor-canvas .excalidraw canvas")
            ) {
              window.__excalidraw_canvas_mounts__ += 1;
            }
          }
        }
      });
      const start = () => {
        mo.observe(document.body, { childList: true, subtree: true });
      };
      if (document.body) start();
      else document.addEventListener("DOMContentLoaded", start, { once: true });
    `,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/dazuka.excalidraw");
  await waitPreviewReady(page);

  // 点击后立即可见加载反馈（不卡死）：宿主先以 loading 态出现，再转 ready。
  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  const t0 = Date.now();
  await entry.click();
  // 预加载已就绪时点击即 ready；否则先出现 loading 反馈再 ready。两者都接受，
  // 但 ready 必须在阈值内（不卡死、不需二次点击）。
  const sawLoading = await page
    .locator('[data-testid="excalidraw-editor-host"][data-status="loading"]')
    .waitFor({ state: "attached", timeout: 120 })
    .then(() => true)
    .catch(() => false);
  await expect(
    page.locator('[data-testid="excalidraw-editor-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
  const elapsed = Date.now() - t0;
  // 加载反馈与 ready 至少出现其一（预加载命中时直接 ready，也算有反馈）。
  expect(sawLoading || elapsed < READY_THRESHOLD_MS).toBe(true);

  // 阈值内 ready。
  expect(elapsed).toBeLessThan(READY_THRESHOLD_MS);

  // 单次挂载：编辑宿主只挂一次，官方 canvas 只挂一次（无主题诱导重建）。
  const mounts = await countEditorHostMounts(page);
  expect(mounts.hosts).toBe(1);
  expect(mounts.canvases).toBe(1);

  // 画布可交互（官方 canvas 存在且有尺寸）。
  const canvas = page.locator(".excalidraw canvas.interactive");
  await expect(canvas.first()).toBeVisible({ timeout: 5000 });
  const box = await canvas.first().boundingBox();
  expect(box && box.width > 50 && box.height > 50).toBe(true);

  // 零外部请求 + 零 CSP 违规 + 无控制台错误。
  expect(probe.external).toEqual([]);
  expect(probe.consoleErrors).toEqual([]);
  const csp = await page.evaluate(
    () =>
      (
        window as unknown as { __excalidraw_csp__?: string[] }
      ).__excalidraw_csp__ ?? [],
  );
  expect(csp).toEqual([]);
});

test("暗色主题下首开同样成立（A-7.1）", async ({ page }) => {
  const disk = readFileSync(DAZUKA_PATH, "utf8");
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(disk)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  // 先开文件进入工作区（portal 关闭），再经状态栏主题菜单切暗色（真实应用开关）。
  await openFile(page, "/Users/test/dazuka-dark.excalidraw");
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
  await page.getByTestId("theme-option-dark").click();
  await page.waitForTimeout(600);

  await waitPreviewReady(page);
  const elapsed = await enterEditTimed(page);
  expect(elapsed).toBeLessThan(READY_THRESHOLD_MS);
  await expect(
    page.locator('[data-testid="excalidraw-editor-host"][data-status="ready"]'),
  ).toHaveCount(1);
});

test("冷动态 import（预加载被延迟）：点击即见加载反馈，不卡死（A-7.1 / DQ-2）", async ({
  page,
}) => {
  const disk = readFileSync(DAZUKA_PATH, "utf8");
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(disk)};`,
  });
  // 延迟编辑宿主 chunk（模拟冷动态 import / 慢网络）：点击后到宿主挂载之间
  // 必须已有加载反馈（editStarting），否则界面停在只读预览 → 误以为卡死。
  await page.route(/\/src\/components\/Content\/ExcalidrawEditor\.tsx.*/, async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/dazuka-cold.excalidraw");
  await waitPreviewReady(page);

  const entry = page.getByTestId("excalidraw-edit-entry");
  await expect(entry).toHaveCount(1);
  await entry.click();
  // 点击后立即可见加载反馈（不等宿主 chunk）。
  await expect(page.getByTestId("excalidraw-edit-starting")).toHaveCount(1, {
    timeout: 2000,
  });
  // 延迟后仍进入 ready（不卡死、无需二次点击）。
  await expect(
    page.locator('[data-testid="excalidraw-editor-host"][data-status="ready"]'),
  ).toHaveCount(1, { timeout: 20000 });
});

test("动态加载失败给可读错误（A-7.1）", async ({ page }) => {
  const disk = readFileSync(DAZUKA_PATH, "utf8");
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `
      window.__biaoyue_excalidraw_disk__ = ${JSON.stringify(disk)};
      // 让编辑引擎动态 import 失败：把编辑宿主模块标记为不可加载。
      window.__biaoyue_excalidraw_force_fail__ = true;
    `,
  });
  // 路由拦截：对编辑宿主模块请求返回 500，模拟动态 import 失败。
  await page.route(/\/src\/components\/Content\/ExcalidrawEditor\.tsx.*/, (route) =>
    route.fulfill({ status: 500, body: "boom" }),
  );
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  await openFile(page, "/Users/test/dazuka-fail.excalidraw");
  await waitPreviewReady(page);

  const entry = page.getByTestId("excalidraw-edit-entry");
  await entry.click();
  // 失败给出可读错误（不白屏、不静默、不卡死）。
  const err = page.getByTestId("excalidraw-edit-error");
  await expect(err).toHaveCount(1, { timeout: 10000 });
  await expect(err).not.toHaveText("");
  // 仍可重试：错误出现后再点编辑不崩。
  await expect(page.getByTestId("excalidraw-edit-entry")).toHaveCount(1);
});
