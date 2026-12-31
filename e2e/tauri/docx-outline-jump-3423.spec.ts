import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3423");

mkdirSync(ART, { recursive: true });

const TARGET_TEXT = "远章";
const TARGET_KEY = "heading:远章:24:b24";
const TARGET_BLOCK = 24;

const SLICES = [
  ...Array.from({ length: 8 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
  })),
  { index: 8, blockCount: 14, blockIndexStart: TARGET_BLOCK },
  ...Array.from({ length: 3 }, (_, k) => ({
    index: 9 + k,
    blockCount: 3,
    blockIndexStart: TARGET_BLOCK + 14 + k * 3,
  })),
];

const FAR_UNITS = Array.from({ length: 14 }, (_, i) => ({
  kind: i === 0 ? "heading" : "paragraph",
  headingPath: [TARGET_TEXT],
  blockIndex: TARGET_BLOCK + i,
  contentHash: `b${TARGET_BLOCK + i}`,
  blockKey:
    i === 0
      ? TARGET_KEY
      : `paragraph:${TARGET_TEXT}:${TARGET_BLOCK + i}:b${TARGET_BLOCK + i}`,
  ...(i === 0
    ? { heading: { level: 1, runs: [{ text: TARGET_TEXT }] } }
    : { paragraph: { runs: [{ text: `段落 ${TARGET_BLOCK + i}` }] } }),
}));

async function boot(
  page: Page,
  opts?: {
    sliceDelayMs?: number;
    failIndexes?: number[];
    extraInit?: string;
    preInit?: string;
  },
) {
  if (opts?.preInit) {
    await page.addInitScript({ content: opts.preInit });
  }
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content:
      `window.__biaoyue_docx_stream_manifest_override__ = ${JSON.stringify(SLICES)};` +
      `window.__biaoyue_docx_structure__ = ${JSON.stringify(FAR_UNITS)};` +
      `window.__biaoyue_docx_stream_slice_delay_ms__ = ${opts?.sliceDelayMs ?? 0};` +
      `window.__biaoyue_docx_stream_slice_fail_indexes__ = ${JSON.stringify(opts?.failIndexes ?? [])};`,
  });
  if (opts?.extraInit) {
    await page.addInitScript({ content: opts.extraInit });
  }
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

async function scrollDocxToRatio(page: Page, ratio: number) {
  return page.evaluate((r) => {
    const body = document.querySelector<HTMLElement>(".docx-body");
    let cur: HTMLElement | null = body?.parentElement ?? null;
    while (cur) {
      if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
        const max = cur.scrollHeight - cur.clientHeight;
        cur.scrollTop = max * r;
        cur.dispatchEvent(new Event("scroll"));
        return {
          ok: true,
          scrollTop: cur.scrollTop,
          max,
          scrollHeight: cur.scrollHeight,
          clientHeight: cur.clientHeight,
        };
      }
      cur = cur.parentElement;
    }
    return {
      ok: false,
      scrollTop: 0,
      max: 0,
      scrollHeight: 0,
      clientHeight: 0,
    };
  }, ratio);
}

async function getDocxScrollInfo(page: Page) {
  return page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".docx-body");
    let cur: HTMLElement | null = body?.parentElement ?? null;
    while (cur) {
      if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
        return {
          scrollTop: cur.scrollTop,
          scrollHeight: cur.scrollHeight,
          clientHeight: cur.clientHeight,
        };
      }
      cur = cur.parentElement;
    }
    return null;
  });
}

async function waitForSliceMounted(page: Page, index: number, timeout = 15000) {
  await expect(page.locator(`.docx-slice[data-slice="${index}"]`)).toHaveCount(
    1,
    { timeout },
  );
}

async function mountedSliceIndexes(page: Page): Promise<number[]> {
  return page.evaluate(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    )
      .map((el) => Number(el.getAttribute("data-slice")))
      .sort((a, b) => a - b),
  );
}

test("01-jump-churn: 点击大纲目标时滚动 churn，目标片挂载且落位到标题", async ({
  page,
}) => {
  // Slow down slices so we can create scroll churn while target slice is loading.
  await boot(page, { sliceDelayMs: 250 });
  await openDocx(page, "/Users/test/jump-churn.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });
  await waitForSliceMounted(page, 0);
  await waitForSliceMounted(page, 1);

  // Scroll to middle so slice 8 is unmounted (best-effort; virtualization decides exact slice).
  await scrollDocxToRatio(page, 0.45);
  await page.waitForTimeout(300);
  // If slice 8 still mounted (small viewport), scroll further.
  if (await page.locator('.docx-slice[data-slice="8"]').count()) {
    await scrollDocxToRatio(page, 0.2);
    await page.waitForTimeout(300);
  }
  await expect(page.locator('.docx-slice[data-slice="8"]')).toHaveCount(0);

  // Click outline target (远章) while we will churn scroll.
  const outlineItem = page
    .getByTestId("docx-outline-item")
    .filter({ hasText: TARGET_TEXT });
  await expect(outlineItem).toBeVisible({ timeout: 10000 });
  await outlineItem.click();

  // Churn: scroll around while target slice is mounting.
  await scrollDocxToRatio(page, 0.95);
  await page.waitForTimeout(60);
  await scrollDocxToRatio(page, 0.1);
  await page.waitForTimeout(60);
  await scrollDocxToRatio(page, 0.9);

  // Target slice mounts and anchor becomes present.
  await waitForSliceMounted(page, 8, 15000);
  const anchor = page.locator(`[data-biaoyue-anchor="${TARGET_KEY}"]`);
  await expect(anchor).toHaveCount(1, { timeout: 15000 });

  // Window should include target ±1 neighbors (no blank placeholders in viewport window).
  await waitForSliceMounted(page, 7, 15000);
  await waitForSliceMounted(page, 9, 15000);

  // Landing: target heading should be near top of scroller (scrollIntoView block:start effect).
  await expect
    .poll(
      async () => {
        return page.evaluate((key) => {
          const target = document.querySelector<HTMLElement>(
            `[data-biaoyue-anchor="${key}"]`,
          );
          const body = document.querySelector<HTMLElement>(".docx-body");
          if (!target || !body) return null;
          let cur: HTMLElement | null = body.parentElement;
          let scroller: HTMLElement | null = null;
          while (cur) {
            if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
              scroller = cur;
              break;
            }
            cur = cur.parentElement;
          }
          if (!scroller) return null;
          const t = target.getBoundingClientRect();
          const s = scroller.getBoundingClientRect();
          return { delta: t.top - s.top, scrollerH: s.height };
        }, TARGET_KEY);
      },
      { timeout: 15000 },
    )
    .toMatchObject({});

  const pos = await page.evaluate((key) => {
    const target = document.querySelector<HTMLElement>(
      `[data-biaoyue-anchor="${key}"]`,
    );
    const body = document.querySelector<HTMLElement>(".docx-body");
    if (!target || !body) return null;
    let cur: HTMLElement | null = body.parentElement;
    let scroller: HTMLElement | null = null;
    while (cur) {
      if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
        scroller = cur;
        break;
      }
      cur = cur.parentElement;
    }
    if (!scroller) return null;
    const t = target.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    return { delta: t.top - s.top, scrollerH: s.height };
  }, TARGET_KEY);
  expect(pos).not.toBeNull();
  // Target heading near top of viewport (allow some margin for sticky/scroll-margin).
  expect(pos!.delta).toBeGreaterThan(-40);
  expect(pos!.delta).toBeLessThan(pos!.scrollerH * 0.35);

  // Mounted window is compact around target (±1 neighborhood present, no far slices forced).
  const mounted = await mountedSliceIndexes(page);
  expect(mounted).toContain(7);
  expect(mounted).toContain(8);
  expect(mounted).toContain(9);

  await page.screenshot({
    path: path.join(ART, "01-jump-churn.png"),
    fullPage: false,
  });
});

test("02-jump-recorrect: 邻片晚挂载导致锚点下移后，落位复核补滚到标题", async ({
  page,
}) => {
  // Delay slices so slice 9 mounts late; we inject drift after initial landing but before slice 9 settles.
  await boot(page, { sliceDelayMs: 500 });
  await openDocx(page, "/Users/test/jump-recorrect.docx");
  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });
  await waitForSliceMounted(page, 1);

  // Scroll away so target is unmounted.
  await scrollDocxToRatio(page, 0.35);
  await waitForSliceMounted(page, 4);

  const outlineItem = page
    .getByTestId("docx-outline-item")
    .filter({ hasText: TARGET_TEXT });
  await expect(outlineItem).toBeVisible({ timeout: 10000 });
  await outlineItem.click();

  // Target slice mounts and initial landing happens.
  await waitForSliceMounted(page, 8, 15000);
  await waitForSliceMounted(page, 7, 15000);
  const anchor = page.locator(`[data-biaoyue-anchor="${TARGET_KEY}"]`);
  await expect(anchor).toHaveCount(1, { timeout: 15000 });

  // Inject spacer above anchor to push it down (simulates late neighbor/layout shift) while slice 9 may still be mounting.
  await page.evaluate((key) => {
    const slice8 = document.querySelector<HTMLElement>(
      '.docx-slice[data-slice="8"]',
    );
    if (!slice8 || document.getElementById("e2e-spacer-3423")) return;
    const spacer = document.createElement("div");
    spacer.id = "e2e-spacer-3423";
    spacer.style.height = "1200px";
    spacer.style.width = "100%";
    spacer.setAttribute("data-e2e-spacer", "1");
    slice8.insertBefore(spacer, slice8.firstChild);
    // Nudge scroll listeners/layout.
    window.dispatchEvent(new Event("resize"));
  }, TARGET_KEY);

  // Slice 9 mounts late; component should recorrect after neighbors settle.
  await waitForSliceMounted(page, 9, 20000);

  // After recorrect, anchor should be near top.
  await expect
    .poll(
      async () => {
        return page.evaluate((key) => {
          const target = document.querySelector<HTMLElement>(
            `[data-biaoyue-anchor="${key}"]`,
          );
          const body = document.querySelector<HTMLElement>(".docx-body");
          if (!target || !body) return null;
          let cur: HTMLElement | null = body.parentElement;
          let scroller: HTMLElement | null = null;
          while (cur) {
            if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
              scroller = cur;
              break;
            }
            cur = cur.parentElement;
          }
          if (!scroller) return null;
          const t = target.getBoundingClientRect();
          const s = scroller.getBoundingClientRect();
          return t.top - s.top;
        }, TARGET_KEY);
      },
      { timeout: 15000, message: "anchor should be near top after recorrect" },
    )
    .toBeLessThan(350);

  const delta = await page.evaluate((key) => {
    const target = document.querySelector<HTMLElement>(
      `[data-biaoyue-anchor="${key}"]`,
    );
    const body = document.querySelector<HTMLElement>(".docx-body");
    if (!target || !body) return null;
    let cur: HTMLElement | null = body.parentElement;
    let scroller: HTMLElement | null = null;
    while (cur) {
      if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
        scroller = cur;
        break;
      }
      cur = cur.parentElement;
    }
    if (!scroller) return null;
    const t = target.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    return t.top - s.top;
  }, TARGET_KEY);
  expect(delta).not.toBeNull();
  expect(delta!).toBeGreaterThan(-40);
  expect(delta!).toBeLessThan(400);

  await page.screenshot({
    path: path.join(ART, "02-jump-recorrect.png"),
    fullPage: false,
  });
});

test("03-failed-slice-retry: 首次片字节无效后自动重试一次，内容渲染无空白/错误", async ({
  page,
}) => {
  await boot(page, {
    sliceDelayMs: 0,
    preInit: `
      (function(){
        const waitReady = setInterval(() => {
          const t = window.__TAURI_INTERNALS__;
          if (!t || !t.invoke || t.__wrapped3423) return;
          const orig = t.invoke.bind(t);
          let slice1Calls = 0;
          t.invoke = async (cmd, args) => {
            if (cmd === 'docx_stream_slice' && args && Number(args.index) === 1) {
              slice1Calls += 1;
              window.__slice1Calls__ = slice1Calls;
              if (slice1Calls === 1) {
                return new Uint8Array([0,1,2,3,4,5]).buffer;
              }
            }
            return orig(cmd, args);
          };
          t.__wrapped3423 = true;
          clearInterval(waitReady);
        }, 1);
      })();
    `,
  });

  await openDocx(page, "/Users/test/jump-retry.docx");
  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });

  // Slice 1 should eventually mount after retry.
  await waitForSliceMounted(page, 1, 15000);
  await expect(
    page.locator('.docx-slice-placeholder[data-slice="1"]'),
  ).toHaveCount(0);
  await expect(
    page.locator('.docx-slice[data-slice="1"][data-render-failed="true"]'),
  ).toHaveCount(0);

  const calls = await page.evaluate(
    () =>
      (window as unknown as { __slice1Calls__?: number }).__slice1Calls__ ?? 0,
  );
  expect(calls).toBe(2);

  await page.screenshot({
    path: path.join(ART, "03-failed-slice-retry.png"),
    fullPage: false,
  });
});

test("04-failed-slice-error: 片字节始终无效时显示可见渲染失败错误态", async ({
  page,
}) => {
  await boot(page, {
    sliceDelayMs: 0,
    preInit: `
      (function(){
        const waitReady = setInterval(() => {
          const t = window.__TAURI_INTERNALS__;
          if (!t || !t.invoke || t.__wrapped3423) return;
          const orig = t.invoke.bind(t);
          let slice1Calls = 0;
          t.invoke = async (cmd, args) => {
            if (cmd === 'docx_stream_slice' && args && Number(args.index) === 1) {
              slice1Calls += 1;
              window.__slice1Calls__ = slice1Calls;
              return new Uint8Array([0,1,2,3,4,5]).buffer;
            }
            return orig(cmd, args);
          };
          t.__wrapped3423 = true;
          clearInterval(waitReady);
        }, 1);
      })();
    `,
  });

  await openDocx(page, "/Users/test/jump-failed.docx");
  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });

  const failedPlaceholder = page.locator(
    '.docx-slice-placeholder[data-slice="1"][data-render-failed="true"]',
  );
  await expect(failedPlaceholder).toBeVisible({ timeout: 15000 });
  await expect(failedPlaceholder).toContainText("渲染失败");

  const calls = await page.evaluate(
    () =>
      (window as unknown as { __slice1Calls__?: number }).__slice1Calls__ ?? 0,
  );
  expect(calls).toBe(2);
  await expect(page.locator('.docx-slice[data-slice="1"]')).toHaveCount(0);

  // 错误态占位高（估算 ~1056px），scrollIntoViewIfNeeded 后「渲染失败」文字仍在
  // 视口上沿之外（top≈-114，文字在占位顶部）；用 scroller.scrollTop 精确对齐占位
  // 顶部，保证错误文字入镜。
  await failedPlaceholder.evaluate((el) => {
    let cur: HTMLElement | null = el.parentElement;
    while (cur) {
      const st = getComputedStyle(cur);
      if (st.overflowY === "auto" || st.overflowY === "scroll") break;
      cur = cur.parentElement;
    }
    if (!cur) return;
    cur.scrollTop = Math.max(
      0,
      el.offsetTop - cur.getBoundingClientRect().top + cur.scrollTop,
    );
  });
  await page.screenshot({
    path: path.join(ART, "04-failed-slice-error.png"),
    fullPage: false,
  });
});
