import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3087");
const ART_12 = path.resolve(process.cwd(), ".artifacts/3088");

mkdirSync(ART, { recursive: true });
mkdirSync(ART_12, { recursive: true });

async function boot(page: Page) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

async function openDocx(page: Page, filePath: string) {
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

test("流式路径：片 0 容器渲染、正文可读、无错误态", async ({ page }) => {
  await boot(page);
  await openDocx(page, "/Users/test/stream.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });
  await expect(content.locator('[data-slice="0"]')).toHaveCount(1);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await expect(content).toContainText("Synthetic fixture");

  await page.screenshot({ path: path.join(ART, "stream-slice-0.png") });
});

test("回退路径：manifest 失败仍渲染全量、无错误态、无片容器", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_docx_stream_fail__ = ["/Users/test/fallback.docx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openDocx(page, "/Users/test/fallback.docx");
  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await expect(content.locator('[data-slice="0"]')).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "fallback-full-render.png") });
});

test("损坏文件错误态：字节损坏不白屏，错误态可读", async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_asset_fetch_fail__ = ["/Users/test/corrupt.docx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openDocx(page, "/Users/test/corrupt.docx");
  const shell = page.getByTestId("docx-viewer");
  await expect(shell.locator(".docx-error")).toBeVisible({
    timeout: 20000,
  });
  await expect(page.getByTestId("docx-viewer-content")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "corrupt-error-state.png") });
});

test("缓存重开：二次打开同一 docx 内容恢复、无错误态", async ({ page }) => {
  await boot(page);
  await openDocx(page, "/Users/test/cache.docx");
  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });

  // 切走再切回（缓存命中路径）：内容恢复、无错误态。
  await openDocx(page, "/Users/test/other.md");
  await openDocx(page, "/Users/test/cache.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
    { timeout: 20000 },
  );
  await expect(page.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "cache-reopen.png") });
});

const FIVE_SLICES = [
  { index: 0, blockCount: 3, blockIndexStart: 0 },
  { index: 1, blockCount: 3, blockIndexStart: 3 },
  { index: 2, blockCount: 3, blockIndexStart: 6 },
  { index: 3, blockCount: 3, blockIndexStart: 9 },
  { index: 4, blockCount: 3, blockIndexStart: 12 },
];

async function bootMultiSlice(
  page: Page,
  sliceDelayMs = 0,
  slices: Array<{
    index: number;
    blockCount: number;
    blockIndexStart: number;
  }> = FIVE_SLICES,
  failIndexes: number[] = [],
) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content:
      `window.__biaoyue_docx_stream_manifest_override__ = ${JSON.stringify(slices)};` +
      `window.__biaoyue_docx_stream_slice_delay_ms__ = ${sliceDelayMs};` +
      `window.__biaoyue_docx_stream_slice_fail_indexes__ = ${JSON.stringify(failIndexes)};`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
}

/** docx 正文滚在外层 .content-scroll，不在 .docx-body 上。 */
function scrollDocxBy(page: Page, ratio: number) {
  return page.evaluate((r) => {
    const body = document.querySelector<HTMLElement>(".docx-body");
    let cur: HTMLElement | null = body?.parentElement ?? null;
    while (cur) {
      if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
        cur.scrollTop = (cur.scrollHeight - cur.clientHeight) * r;
        cur.dispatchEvent(new Event("scroll"));
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }, ratio);
}

function hasDocxScroller(page: Page) {
  return page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".docx-body");
    let cur: HTMLElement | null = body?.parentElement ?? null;
    while (cur) {
      if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) return true;
      cur = cur.parentElement;
    }
    return false;
  });
}

test("渐现：打开只预取片 1，滚动近底逐片补齐到全片数（#3203 视口驱动）", async ({
  page,
}) => {
  await bootMultiSlice(page, 150);
  await openDocx(page, "/Users/test/progress.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });
  await expect(content.locator('[data-slice="0"]')).toHaveCount(1);

  // 打开后只预取片 1（片 0 首帧 + 下一片），不后台全量。
  await expect(content.locator(".docx-slice[data-slice]")).toHaveCount(2, {
    timeout: 8000,
  });
  const counts: number[] = [2];
  await page.waitForTimeout(600);
  expect(await content.locator(".docx-slice[data-slice]").count()).toBe(2);

  // 滚近底部逐片补挂：每卷一次 +1，直到全片数。
  for (let expected = 3; expected <= 5; expected += 1) {
    expect(await scrollDocxBy(page, 1)).toBe(true);
    await expect(content.locator(".docx-slice[data-slice]")).toHaveCount(
      expected,
      { timeout: 8000 },
    );
    counts.push(expected);
  }
  expect(counts).toEqual([2, 3, 4, 5]);
  const increasing = counts.every((n, i) => i === 0 || n > counts[i - 1]);
  expect(increasing).toBe(true);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART_12, "slice-progression.png") });
});

test("滚动补片：首帧后立即滚近底部，下一未挂载片 ≤2s 可见", async ({
  page,
}) => {
  await bootMultiSlice(page, 200);
  await openDocx(page, "/Users/test/scroll.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });
  await expect(content.locator('[data-slice="0"]')).toHaveCount(1);

  expect(await hasDocxScroller(page)).toBe(true);

  // #3179：未挂载片无高度，滚近底部时按顺序挂下一个未挂载片（片 1），不跳号。
  expect(await scrollDocxBy(page, 1)).toBe(true);

  const targetSlice = content.locator('[data-slice="1"]');
  await expect(targetSlice).toHaveCount(1, { timeout: 2000 });
  await expect(targetSlice).toContainText("Sample Fidelity Document", {
    timeout: 2000,
  });
  await expect(targetSlice).toBeVisible({ timeout: 2000 });
  const box = await targetSlice.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThan(0);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART_12, "slice-scroll-patch.png") });
});

test("滚动到底：全部片挂载、DOM 增长到全量无缺失", async ({ page }) => {
  await bootMultiSlice(page, 200);
  await openDocx(page, "/Users/test/full.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });
  const nodesBefore = await content.evaluate(
    (el) => el.querySelectorAll("*").length,
  );

  expect(await scrollDocxBy(page, 1)).toBe(true);
  // #3203 视口驱动：打开预取片 1；滚近底部逐片补齐（每卷一次 +1）。
  await expect(content.locator(".docx-slice[data-slice]")).toHaveCount(2, {
    timeout: 8000,
  });
  for (let expected = 3; expected <= 5; expected += 1) {
    expect(await scrollDocxBy(page, 1)).toBe(true);
    await expect(content.locator(".docx-slice[data-slice]")).toHaveCount(
      expected,
      { timeout: 8000 },
    );
  }

  await expect(content.locator(".docx-slice[data-slice]")).toHaveCount(5, {
    timeout: 6000,
  });
  const indexes = await content
    .locator(".docx-slice[data-slice]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-slice")));
  expect(indexes).toEqual(["0", "1", "2", "3", "4"]);
  const nodesAfter = await content.evaluate(
    (el) => el.querySelectorAll("*").length,
  );
  expect(nodesAfter).toBeGreaterThan(nodesBefore);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART_12, "slice-full-mount.png") });
});

test("单片失败不中断渐现：失败片跳过、后续片仍挂载、无整页错误态", async ({
  page,
}) => {
  await bootMultiSlice(
    page,
    0,
    [
      { index: 0, blockCount: 3, blockIndexStart: 0 },
      { index: 1, blockCount: 3, blockIndexStart: 3 },
      { index: 2, blockCount: 3, blockIndexStart: 6 },
    ],
    [1],
  );

  await openDocx(page, "/Users/test/slice-fail.docx");
  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });

  await expect(content.locator('[data-slice="2"]')).toHaveCount(1, {
    timeout: 4000,
  });
  await expect(content.locator('[data-slice="1"]')).toHaveCount(0);
  await expect(content.locator(".docx-slice")).toHaveCount(2);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART_12, "slice-single-fail.png") });
});
