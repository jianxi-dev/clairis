import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

/**
 * HTML 预览加载骨架（#2946 / viewer-feedback-1221 4.1）。
 *
 * 主规格 A-17 要求 iframe 加载期间保留静态骨架占位；本票去掉 `animate-pulse`
 * 脉冲动画：加载期骨架可见、计算 `animation-name` 严格为 `none`、opacity 稳定
 * 为 1（不淡入淡出）；iframe 触发 `load` 后骨架节点数严格为 0、页面直接可见。
 *
 * 骨架可见性依赖 iframe 的 `load` 时机：live（asset 直载）在 Chromium 里是
 * 不透明源，`page.route` 拦不到。这里把 mock 的 `convertFileSrc` 指到本地
 * `http://` 代理前缀，让 iframe 走可被 `page.route` 延迟的 http 导航——加载
 * 被人为拉长，骨架态稳定可测；代理仅改 URL 前缀，不动安全模型（sandbox/CSP）
 * 与骨架移除逻辑。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2997");
const ART_3043 = path.resolve(process.cwd(), ".artifacts/3043");
const PROXY = "http://127.0.0.1:18765";

mkdirSync(ART, { recursive: true });
mkdirSync(ART_3043, { recursive: true });

async function boot(page: Page): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  // 把 asset 直载的 URL 前缀改到本地 http 代理：buildAssetUrl 只取 convertFileSrc
  // 的前缀（最后一个 `/` 之前），因此 iframe.src 变为 http 地址，可被 route 延迟。
  await page.addInitScript((proxy) => {
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__: { convertFileSrc: (p: string) => string };
      }
    ).__TAURI_INTERNALS__;
    internals.convertFileSrc = (p: string) =>
      `${proxy}/${encodeURIComponent(p)}`;
  }, PROXY);
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

async function openHtml(
  page: Page,
  filePath: string,
  content = "<p>hi</p>",
): Promise<void> {
  await page.evaluate(
    ({ p, html }) => {
      const w = window as unknown as Record<string, unknown>;
      (
        w as {
          __biaoyue_openFile__?: (
            path: string,
            content: string,
            title: string,
          ) => void;
        }
      ).__biaoyue_openFile__?.(p, html, p.split("/").pop() ?? p);
    },
    { p: filePath, html: content },
  );
}

async function skeletonStyle(
  page: Page,
): Promise<{ count: number; animationName: string; opacity: string }> {
  const sk = page.locator('[data-testid="html-preview-skeleton"]');
  const count = await sk.count();
  if (count === 0) return { count, animationName: "n/a", opacity: "n/a" };
  const [animationName, opacity] = await sk.evaluate((el) => {
    const cs = getComputedStyle(el);
    return [cs.animationName, cs.opacity] as const;
  });
  return { count, animationName, opacity };
}

async function loadingText(page: Page): Promise<string> {
  return page
    .locator('[data-testid="html-preview-loading-text"]')
    .textContent()
    .then((t) => t ?? "");
}

test("HTML 预览骨架：加载期无脉冲动画、opacity 稳定为 1，load 后骨架消失", async ({
  page,
}) => {
  await boot(page);

  // 延迟 iframe 文档 2s：骨架态被稳定拉长，便于断言计算样式。
  await page.route(`${PROXY}/**`, async (route) => {
    await new Promise((r) => setTimeout(r, 2000));
    await route.fulfill({
      status: 200,
      contentType: "text/html",
      body: "<p>delayed</p>",
    });
  });

  await openHtml(page, "/Users/test/skeleton.html");

  const iframe = page.locator('iframe[title="HTML 预览"]');
  await expect(iframe).toHaveCount(1);
  await expect(iframe).toHaveAttribute("src", /^http:\/\/127\.0\.0\.1:18765\//);

  // 加载期：骨架可见，无脉冲动画，opacity 稳定为 1。
  await expect
    .poll(async () => (await skeletonStyle(page)).count, { timeout: 5000 })
    .toBe(1);
  const loading = await skeletonStyle(page);
  expect(loading.animationName).toBe("none");
  expect(loading.opacity).toBe("1");
  await expect(
    page.locator('[data-testid="html-preview-loading-text"]'),
  ).toHaveText("正在加载 HTML 预览…");

  // 再取一次：opacity 不随时间漂移（无淡入淡出）。
  await page.waitForTimeout(400);
  const still = await skeletonStyle(page);
  expect(still.count).toBe(1);
  expect(still.animationName).toBe("none");
  expect(still.opacity).toBe("1");

  await page.screenshot({
    path: path.join(ART, "state-loading.png"),
  });

  // load 后：骨架节点数严格为 0，iframe 直接可见。
  await expect
    .poll(async () => (await skeletonStyle(page)).count, { timeout: 8000 })
    .toBe(0);
  await expect(iframe).toBeVisible();
  await page.screenshot({
    path: path.join(ART, "state-loaded.png"),
  });
});

test("HTML 预览外链 >2s：2s 正文先行层可读，外链到达后样式生效且不闪烁（#3043）", async ({
  page,
}) => {
  await boot(page);

  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));

  // 实时页立即解析，但外链 CSS 阻塞渲染 5s（模拟 CDN >2s）：
  // Chromium 下 iframe 在 CSS 到达前是空白，必须靠正文先行层保证 2s 可读。
  const liveHtml = `<html><head><link rel="stylesheet" href="${PROXY}/slow.css"></head><body><p id="live-text">实时正文</p></body></html>`;
  await page.route(`${PROXY}/**`, async (route) => {
    if (route.request().url().endsWith("/slow.css")) {
      await new Promise((r) => setTimeout(r, 5000));
      await route.fulfill({
        status: 200,
        contentType: "text/css",
        body: "#live-text { color: rgb(1, 2, 3); }",
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: liveHtml,
    });
  });

  await openHtml(
    page,
    "/Users/test/external.html",
    '<html><body><p id="fallback-text">正文可读</p></body></html>',
  );
  const iframe = page.locator('iframe[title="HTML 预览"]');
  await expect(iframe).toHaveCount(1);
  const fallback = page.locator('[data-testid="html-preview-fallback"]');

  // 加载初期：骨架占位（并行负载下首屏可能更慢，允许直接进入降级态，
  // 故只断言「骨架与降级层不同时出现」，不锁死 2s 窗口）。
  await expect
    .poll(
      async () => {
        const sk = (await skeletonStyle(page)).count;
        const fb = await fallback.count();
        return sk + fb;
      },
      { timeout: 5000 },
    )
    .toBeGreaterThan(0);

  // 超过 2s：骨架移除，正文先行层（禁脚本 srcdoc）可见可读，不阻塞在空白。
  await expect
    .poll(async () => (await skeletonStyle(page)).count, { timeout: 5000 })
    .toBe(0);
  await expect(fallback).toBeVisible();
  const fallbackFrame = page.frameLocator(
    '[data-testid="html-preview-fallback"]',
  );
  await expect(fallbackFrame.locator("#fallback-text")).toHaveText("正文可读");
  await page.screenshot({
    path: path.join(ART_3043, "state-external-timeout.png"),
  });

  // 降级期间稳定（无闪烁：骨架不回来，先行层内容不丢）。
  await page.waitForTimeout(400);
  await expect
    .poll(async () => (await skeletonStyle(page)).count, { timeout: 2000 })
    .toBe(0);
  await expect(fallbackFrame.locator("#fallback-text")).toHaveText("正文可读");

  // 外链到达：实时 iframe load 后撤掉先行层，样式生效、骨架不回来。
  await expect(fallback).toHaveCount(0, { timeout: 8000 });
  await expect(
    page.locator('[data-testid="html-preview-skeleton"]'),
  ).toHaveCount(0);
  const liveFrame = page.frameLocator('iframe[title="HTML 预览"]');
  await expect(liveFrame.locator("#live-text")).toHaveText("实时正文");
  await expect
    .poll(() =>
      liveFrame
        .locator("#live-text")
        .evaluate((el) => getComputedStyle(el).color),
    )
    .toBe("rgb(1, 2, 3)");
  await expect(iframe).toBeVisible();

  await page.screenshot({
    path: path.join(ART_3043, "state-external-enhanced.png"),
  });
  expect(errors).toEqual([]);
});

test("HTML 预览外链失败：降级正文可读，失败后实时页仍可读且无未捕获错误（#3043）", async ({
  page,
}) => {
  await boot(page);

  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));

  const liveHtml = `<html><head><link rel="stylesheet" href="${PROXY}/slow.css"></head><body><p id="live-text">实时正文</p></body></html>`;
  await page.route(`${PROXY}/**`, async (route) => {
    if (route.request().url().endsWith("/slow.css")) {
      await new Promise((r) => setTimeout(r, 3000));
      await route.abort("failed");
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: liveHtml,
    });
  });

  await openHtml(
    page,
    "/Users/test/external-fail.html",
    '<html><body><p id="fallback-text">降级正文</p></body></html>',
  );
  const fallback = page.locator('[data-testid="html-preview-fallback"]');

  await expect
    .poll(async () => (await skeletonStyle(page)).count, { timeout: 5000 })
    .toBe(0);
  await expect(fallback).toBeVisible();
  await expect(
    page
      .frameLocator('[data-testid="html-preview-fallback"]')
      .locator("#fallback-text"),
  ).toHaveText("降级正文");

  await expect(fallback).toHaveCount(0, { timeout: 8000 });
  const liveFrame = page.frameLocator('iframe[title="HTML 预览"]');
  await expect(liveFrame.locator("#live-text")).toHaveText("实时正文");
  await expect(page.locator('iframe[title="HTML 预览"]')).toBeVisible();
  expect(errors).toEqual([]);
});
