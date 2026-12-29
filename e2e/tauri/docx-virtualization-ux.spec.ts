import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { buildCrossSliceNumberingSlices } from "../helpers/cross-slice-numbering-docx";

/**
 * 视口虚拟化 UX 回归（#3375 / fix/docx-virtualization-ux）。
 *
 * 锁定三条真实浏览器行为：
 * 1. 编号作用域：多片同挂时片 0 的编号不被后挂片的 counter-reset 覆盖；
 *    大纲显示结构层 heading.number 前缀。
 * 2. 一次滚到底：最后一片挂载、占位移除，且滚动保持贴底（占位→实测的 scrollTop 补偿）。
 * 3. 大纲直跳：点击远片大纲项直接切虚拟窗口到目标片（不逐波挂载中间片），目标片保持挂载。
 *
 * 编号断言按 CSS counter 语义在真实渲染上求值（getComputedStyle + 每片 style），
 * 与 docx-cross-slice-numbering.spec.ts 的 readNumbering 同口径。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3375");
const ART_3382 = path.resolve(process.cwd(), ".artifacts/3382");
mkdirSync(ART, { recursive: true });
mkdirSync(ART_3382, { recursive: true });

async function bootWith(page: Page, content: string) {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({ content });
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

/** docx 正文的真实滚动容器：docx 专用常驻层 `.docx-keepalive-layer`（overflow:auto）。 */
function scrollDocxBy(page: Page, ratio: number) {
  return page.evaluate((r) => {
    const body = document.querySelector<HTMLElement>(".docx-body");
    let cur: HTMLElement | null = body?.parentElement ?? null;
    while (cur) {
      if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
        const max = cur.scrollHeight - cur.clientHeight;
        cur.scrollTop = max * r;
        cur.dispatchEvent(new Event("scroll"));
        return { found: true, max, clientHeight: cur.clientHeight };
      }
      cur = cur.parentElement;
    }
    return { found: false, max: 0, clientHeight: 0 };
  }, ratio);
}

function scrollDocxToBottom(page: Page) {
  return page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".docx-body");
    let cur: HTMLElement | null = body?.parentElement ?? null;
    while (cur) {
      if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
        cur.scrollTop = cur.scrollHeight - cur.clientHeight;
        cur.dispatchEvent(new Event("scroll"));
        return {
          found: true,
          scrollTop: cur.scrollTop,
          scrollHeight: cur.scrollHeight,
          clientHeight: cur.clientHeight,
        };
      }
      cur = cur.parentElement;
    }
    return { found: false, scrollTop: 0, scrollHeight: 0, clientHeight: 0 };
  });
}

function isAtBottom(page: Page) {
  return page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".docx-body");
    let cur: HTMLElement | null = body?.parentElement ?? null;
    while (cur) {
      if (/(auto|scroll)/.test(getComputedStyle(cur).overflowY)) {
        return cur.scrollHeight - cur.scrollTop - cur.clientHeight <= 2;
      }
      cur = cur.parentElement;
    }
    return false;
  });
}

/**
 * 按 CSS counter 语义求值每个 `docx-num-*` 段落的编号文本。
 * 片作用域：每片先读自己的 `style[data-docx-counter]`（`.docx-slice[data-slice="N"]
 * { counter-reset: ... }`），再按 DOM 顺序做段级 counter-set / ::before counter-increment。
 */
function readNumbering(page: Page) {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(
      '[data-testid="docx-viewer-content"]',
    );
    if (!root) return null;
    const parseList = (str: string) => {
      const out: Array<[string, number]> = [];
      if (!str || str === "none") return out;
      const parts = str.split(/\s+/);
      for (let i = 0; i + 1 < parts.length; i += 2) {
        const val = Number(parts[i + 1]);
        if (parts[i] && !Number.isNaN(val)) out.push([parts[i], val]);
      }
      return out;
    };
    const items: Array<{
      slice: string | null;
      cls: string;
      text: string;
      resolved: string;
    }> = [];
    const slices = Array.from(
      root.querySelectorAll<HTMLElement>(".docx-slice[data-slice]"),
    );
    for (const sliceEl of slices) {
      const slice = sliceEl.getAttribute("data-slice");
      const counters: Record<string, number> = {};
      // 片作用域 reset：只认本片容器内的 counter style（不再有 :root）。
      const style = sliceEl.querySelector<HTMLStyleElement>(
        "style[data-docx-counter]",
      );
      if (style) {
        const text = style.textContent ?? "";
        const resetMatch = /counter-reset:\s*([^;}]+)/.exec(text);
        if (resetMatch) {
          for (const [n, v] of parseList(resetMatch[1])) counters[n] = v;
        }
      }
      for (const p of Array.from(
        sliceEl.querySelectorAll<HTMLElement>("p[class*='docx-num-']"),
      )) {
        for (const [n, v] of parseList(getComputedStyle(p).counterSet))
          counters[n] = v;
        const before = getComputedStyle(p, "::before");
        for (const [n, v] of parseList(before.counterIncrement))
          counters[n] = (counters[n] ?? 0) + v;
        const resolved = before.content
          .replace(
            /counter\(\s*([A-Za-z0-9_-]+)\s*(?:,\s*[a-z-]+)?\s*\)/g,
            (_, n: string) => String(counters[n] ?? 0),
          )
          .replace(/\\9/g, "\t")
          .replace(/\\a0/gi, "\u00a0")
          .replace(/^"|"$/g, "");
        items.push({
          slice,
          cls: p.className,
          text: (p.textContent ?? "").trim(),
          resolved,
        });
      }
    }
    return { items };
  });
}

function numberFor(
  items: Array<{ text: string; resolved: string }>,
  text: string,
): string {
  const hit = items.find((i) => i.text === text);
  if (!hit) throw new Error(`未找到编号段落：${text}`);
  return hit.resolved;
}

test("编号作用域：多片同挂时片 0 编号不被后挂片覆盖 + 大纲显示标题编号", async ({
  page,
}) => {
  const slices = await buildCrossSliceNumberingSlices({ fillerChars: 2000 });
  // 10 片（>8 触发 ±1 窗口虚拟化）；片 0 = slice0（Chapter One / Item 1..12），
  // 片 1..9 = slice1（Next Chapter / Item 13..20 / Nested under 20）。
  const manifest = Array.from({ length: 10 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
    counterOffsets:
      i === 0
        ? { "1-0": 0, "1-1": 0, "2-0": 0 }
        : { "1-0": 12, "1-1": 0, "2-0": 1 },
  }));
  const structure = [
    {
      kind: "heading",
      headingPath: ["小节"],
      blockIndex: 0,
      contentHash: "h0",
      blockKey: "heading:小节:0:h0",
      heading: { level: 2, runs: [{ text: "小节" }], number: "1.1" },
    },
  ];

  await bootWith(
    page,
    `window.__biaoyue_docx_stream_manifest_override__ = ${JSON.stringify(manifest)};` +
      // 每片都要给 bytes：未列出的 index 会回落到内置 fixture（sample-fidelity），
      // 内容不对。片 0 = slice0，片 1..9 = slice1。
      `window.__biaoyue_docx_stream_slice_bytes__ = ${JSON.stringify(
        Object.fromEntries(
          Array.from({ length: 10 }, (_, i) => [
            String(i),
            i === 0 ? slices.slice0Base64 : slices.slice1Base64,
          ]),
        ),
      )};` +
      `window.__biaoyue_docx_structure__ = ${JSON.stringify(structure)};`,
  );
  await openDocx(page, "/Users/test/virt-numbering.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Chapter One", { timeout: 20000 });
  await expect(content).toContainText("Item 12", { timeout: 20000 });
  // 大纲由结构层 heading.number 派生（不依赖 DOM 挂载）。
  const outlineItem = content.locator('[data-testid="docx-outline-item"]');
  await expect(outlineItem).toHaveCount(1, { timeout: 10000 });
  await expect(outlineItem).toHaveText("1.1 小节", { timeout: 10000 });

  // 滚到能挂载片 5 的位置（窗口 [4,6]），片 0 仍常驻。
  expect((await scrollDocxBy(page, 0.55)).found).toBe(true);
  await expect(content.locator('.docx-slice[data-slice="5"]')).toHaveCount(1, {
    timeout: 8000,
  });
  await expect(content.locator('.docx-slice[data-slice="0"]')).toHaveCount(1);

  const state = await readNumbering(page);
  expect(state).not.toBeNull();
  // 片 0 的编号来自片 0 自己的 counter-reset（0），不被片 5 的 reset（12）覆盖。
  expect(numberFor(state!.items, "Chapter One")).toContain("1");
  expect(numberFor(state!.items, "Item 12")).toContain("12");
  // 片 5 的编号来自片 5 的 counter-reset（12 → 首项 13）。
  expect(numberFor(state!.items, "Next Chapter")).toContain("2");
  expect(numberFor(state!.items, "Item 13")).toContain("13");
  expect(numberFor(state!.items, "Nested under 20")).toMatch(/20.*1/);

  // 片作用域 style：片 5 / 片 0 各有自己的 counter style，且不含 :root。
  const sliceStyles = await content.evaluate((el) => {
    const pick = (n: string) => {
      const host = el.querySelector<HTMLElement>(
        `.docx-slice[data-slice="${n}"]`,
      );
      const style = host?.querySelector<HTMLStyleElement>(
        "style[data-docx-counter]",
      );
      return style ? (style.textContent ?? "") : null;
    };
    return { slice5: pick("5"), slice0: pick("0") };
  });
  expect(sliceStyles.slice5).not.toBeNull();
  expect(sliceStyles.slice5).toContain('.docx-slice[data-slice="5"]');
  expect(sliceStyles.slice5).toContain("counter-reset:");
  expect(sliceStyles.slice5).not.toContain(":root");
  expect(sliceStyles.slice0).not.toBeNull();
  expect(sliceStyles.slice0).toContain('.docx-slice[data-slice="0"]');

  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.locator('[data-testid="docx-outline-toggle"]').click();
  await expect(outlineItem).toBeHidden({ timeout: 5000 });
  await page.screenshot({ path: path.join(ART, "state-numbering.png") });
  await page.locator('[data-testid="docx-outline-toggle"]').click();
  await expect(outlineItem).toBeVisible({ timeout: 5000 });
  await page.screenshot({ path: path.join(ART, "state-outline-numbered.png") });
});

test("一次滚到底：最后一片挂载、占位移除且滚动保持贴底", async ({ page }) => {
  const slices = await buildCrossSliceNumberingSlices({ fillerChars: 2000 });
  const manifest = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
  }));

  await bootWith(
    page,
    `window.__biaoyue_docx_stream_manifest_override__ = ${JSON.stringify(manifest)};` +
      `window.__biaoyue_docx_stream_slice_bytes__ = ${JSON.stringify({
        0: slices.slice1Base64,
        1: slices.slice1Base64,
      })};` +
      `window.__biaoyue_docx_structure__ = [];`,
  );
  await openDocx(page, "/Users/test/virt-bottom.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Next Chapter", { timeout: 20000 });

  // 一次滚到底（不逐次滚动）。
  const scrolled = await scrollDocxToBottom(page);
  expect(scrolled.found).toBe(true);

  await expect(content.locator('[data-slice="11"]')).toHaveCount(1, {
    timeout: 3000,
  });
  await expect(
    content.locator('.docx-slice-placeholder[data-slice="11"]'),
  ).toHaveCount(0, { timeout: 3000 });

  // 高度测量后仍贴底（占位→实测的 scrollTop 补偿）。
  await page.waitForTimeout(600);
  expect(await isAtBottom(page)).toBe(true);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "state-scroll-bottom.png") });
});

test("大纲直跳：直达目标片不逐波加载，目标片保持挂载", async ({ page }) => {
  // 片 8 = 14 块（与 sample-fidelity.docx 顶层 DOM 14 块一致，锚点对齐）；
  // 其余片 3 块。不注入 slice bytes → docx_stream_slice 返回内置 fixture 字节。
  const manifest = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    blockCount: i === 8 ? 14 : 3,
    blockIndexStart: i === 8 ? 24 : i * 3,
  }));
  const units = Array.from({ length: 14 }, (_, i) => ({
    kind: i === 0 ? "heading" : "paragraph",
    headingPath: ["远章"],
    blockIndex: 24 + i,
    contentHash: `b${24 + i}`,
    blockKey:
      i === 0 ? "heading:远章:24:b24" : `paragraph:远章:${24 + i}:b${24 + i}`,
    ...(i === 0 ? { heading: { level: 1, runs: [{ text: "远章" }] } } : {}),
  }));

  await bootWith(
    page,
    `window.__biaoyue_docx_stream_manifest_override__ = ${JSON.stringify(manifest)};` +
      `window.__biaoyue_docx_structure__ = ${JSON.stringify(units)};`,
  );
  await openDocx(page, "/Users/test/virt-outline-jump.docx");

  const content = page.getByTestId("docx-viewer-content");
  const outlineItem = content.locator('[data-testid="docx-outline-item"]');
  await expect(outlineItem).toHaveCount(1, { timeout: 15000 });

  // 初始只挂片 0/1（片 4/5/6/8 仍是占位）。
  await expect(content.locator('.docx-slice[data-slice="0"]')).toHaveCount(1);
  await expect(content.locator('.docx-slice[data-slice="1"]')).toHaveCount(1, {
    timeout: 8000,
  });
  for (const n of [4, 5, 6, 8]) {
    await expect(content.locator(`.docx-slice[data-slice="${n}"]`)).toHaveCount(
      0,
    );
  }

  await outlineItem.click();
  await expect(content.locator('.docx-slice[data-slice="8"]')).toHaveCount(1, {
    timeout: 3000,
  });
  // 不逐波加载：中间片仍是占位。
  await expect(content.locator('.docx-slice[data-slice="4"]')).toHaveCount(0);
  await expect(content.locator('.docx-slice[data-slice="5"]')).toHaveCount(0);

  // 目标片保持挂载，且锚点落在滚动视口附近。
  await page.waitForTimeout(500);
  await expect(content.locator('.docx-slice[data-slice="8"]')).toHaveCount(1);
  const anchorInView = await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".docx-body");
    let scroller: HTMLElement | null = body?.parentElement ?? null;
    while (scroller) {
      if (/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) break;
      scroller = scroller.parentElement;
    }
    const anchor = document.querySelector<HTMLElement>(
      '[data-biaoyue-anchor="heading:远章:24:b24"]',
    );
    if (!scroller || !anchor) return false;
    const a = anchor.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    const overlaps = a.bottom >= s.top && a.top <= s.bottom;
    const inside = a.top >= s.top && a.top <= s.bottom;
    return overlaps || inside;
  });
  expect(anchorInView).toBe(true);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "state-outline-jump.png") });
});

test("初始片挂载中点击远片大纲仍直达（#3382 IO 竞态）", async ({ page }) => {
  // 12 片：片 8 = 14 块（与内置 fixture DOM 顶层块数一致，锚点才能对位），
  // 其余片 3 块；heading「远章」blockIndex 24 → 片 8。
  const manifest = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    blockCount: i === 8 ? 14 : 3,
    blockIndexStart: i === 8 ? 24 : i * 3,
  }));
  const units = Array.from({ length: 14 }, (_, i) => ({
    kind: i === 0 ? "heading" : "paragraph",
    headingPath: ["远章"],
    blockIndex: 24 + i,
    contentHash: `b${24 + i}`,
    blockKey:
      i === 0 ? "heading:远章:24:b24" : `paragraph:远章:${24 + i}:b${24 + i}`,
    ...(i === 0 ? { heading: { level: 1, runs: [{ text: "远章" }] } } : {}),
  }));

  await bootWith(
    page,
    `window.__biaoyue_docx_stream_manifest_override__ = ${JSON.stringify(manifest)};` +
      // 片 1+ 每片延迟 900ms：初始片 1 挂载在途时点击大纲（复现 #3382 竞态）。
      `window.__biaoyue_docx_stream_slice_delay_ms__ = 900;` +
      `window.__biaoyue_docx_structure__ = ${JSON.stringify(units)};`,
  );
  await openDocx(page, "/Users/test/virt-outline-jump-inflight.docx");

  const content = page.getByTestId("docx-viewer-content");
  const outlineItem = content.locator('[data-testid="docx-outline-item"]');
  await expect(outlineItem).toHaveCount(1, { timeout: 15000 });
  await expect(content).toContainText("Sample Fidelity Document", {
    timeout: 20000,
  });

  // 片 1 挂载在途（延迟 900ms）时立即点击远片大纲：竞态前提是点击瞬间
  // 片 1 的 invoke 尚未 resolve，故断言其占位仍在（未挂载完成）。
  await expect(
    content.locator('.docx-slice-placeholder[data-slice="1"]'),
  ).toHaveCount(1);
  await outlineItem.click();

  // 目标片 8 必须挂载（修复前：旧片在途 → 目标被 cancel，永不挂载）。
  await expect(content.locator('.docx-slice[data-slice="8"]')).toHaveCount(1, {
    timeout: 5000,
  });
  // 锚点存在且落在滚动视口内。
  const anchorInView = await page.evaluate(() => {
    const body = document.querySelector<HTMLElement>(".docx-body");
    let scroller: HTMLElement | null = body?.parentElement ?? null;
    while (scroller) {
      if (/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)) break;
      scroller = scroller.parentElement;
    }
    const anchor = document.querySelector<HTMLElement>(
      '[data-biaoyue-anchor="heading:远章:24:b24"]',
    );
    if (!scroller || !anchor) return false;
    const a = anchor.getBoundingClientRect();
    const s = scroller.getBoundingClientRect();
    const overlaps = a.bottom >= s.top && a.top <= s.bottom;
    const inside = a.top >= s.top && a.top <= s.bottom;
    return overlaps || inside;
  });
  expect(anchorInView).toBe(true);
  // 不逐波加载：中间片仍是占位。
  await expect(content.locator('.docx-slice[data-slice="4"]')).toHaveCount(0);
  await expect(content.locator('.docx-slice[data-slice="5"]')).toHaveCount(0);
  // 目标片保持挂载（旧占位 IO 回调不得反抢窗口）。
  await page.waitForTimeout(500);
  await expect(content.locator('.docx-slice[data-slice="8"]')).toHaveCount(1);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({
    path: path.join(ART_3382, "state-outline-jump-inflight.png"),
  });
});

test("初始片挂载中一次滚到底仍挂载最后片并贴底 + 占位非透明（#3382）", async ({
  page,
}) => {
  const slices = await buildCrossSliceNumberingSlices({ fillerChars: 2000 });
  const manifest = Array.from({ length: 12 }, (_, i) => ({
    index: i,
    blockCount: 3,
    blockIndexStart: i * 3,
  }));

  await bootWith(
    page,
    `window.__biaoyue_docx_stream_manifest_override__ = ${JSON.stringify(manifest)};` +
      `window.__biaoyue_docx_stream_slice_bytes__ = ${JSON.stringify({
        0: slices.slice1Base64,
        1: slices.slice1Base64,
      })};` +
      // 片 1+ 每片延迟 900ms：初始片 1 挂载在途时滚到底（复现 #3382 竞态）。
      `window.__biaoyue_docx_stream_slice_delay_ms__ = 900;` +
      `window.__biaoyue_docx_structure__ = [];`,
  );
  await openDocx(page, "/Users/test/virt-bottom-inflight.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Next Chapter", { timeout: 20000 });

  // 挂载前读占位底色：必须是纸面（修复前 transparent → 透出深色 app-bg 黑屏）。
  const placeholderBg = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".docx-slice-placeholder");
    if (!el) return null;
    return getComputedStyle(el).backgroundColor;
  });
  expect(placeholderBg).not.toBeNull();
  expect(placeholderBg).not.toBe("rgba(0, 0, 0, 0)");
  expect(placeholderBg).not.toBe("transparent");

  // 深色主题下占位同样非透明（否则深色 app 背景透出黑屏）。
  const darkPlaceholderBg = await page.evaluate(() => {
    const root = document.documentElement;
    root.classList.add("dark");
    const el = document.querySelector<HTMLElement>(".docx-slice-placeholder");
    const bg = el ? getComputedStyle(el).backgroundColor : null;
    root.classList.remove("dark");
    return bg;
  });
  expect(darkPlaceholderBg).not.toBeNull();
  expect(darkPlaceholderBg).not.toBe("rgba(0, 0, 0, 0)");
  expect(darkPlaceholderBg).not.toBe("transparent");

  // 片 1 仍在挂载途中时一次滚到底。
  const scrolled = await scrollDocxToBottom(page);
  expect(scrolled.found).toBe(true);

  // 最后一片必须挂载（修复前：当前视口片无法挂载，占位透明 → 全黑屏）。
  await expect(content.locator('[data-slice="11"]')).toHaveCount(1, {
    timeout: 5000,
  });
  await expect(
    content.locator('.docx-slice-placeholder[data-slice="11"]'),
  ).toHaveCount(0, { timeout: 5000 });

  await page.waitForTimeout(800);
  expect(await isAtBottom(page)).toBe(true);
  // 挂载后再读一次占位底色（仍有其它未挂载占位）。
  const placeholderBgAfter = await page.evaluate(() => {
    const el = document.querySelector<HTMLElement>(".docx-slice-placeholder");
    if (!el) return null;
    return getComputedStyle(el).backgroundColor;
  });
  if (placeholderBgAfter !== null) {
    expect(placeholderBgAfter).not.toBe("rgba(0, 0, 0, 0)");
    expect(placeholderBgAfter).not.toBe("transparent");
  }
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({
    path: path.join(ART_3382, "state-scroll-bottom-inflight.png"),
  });
});
