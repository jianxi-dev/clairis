import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { buildCrossSliceNumberingSlices } from "../helpers/cross-slice-numbering-docx";

/**
 * 跨片编号实验与回归守卫（viewer-stream-open 1.3 / #3089）。
 *
 * 断言真实浏览器渲染的编号（CSS counter 按 CSS 语义求值）跨片连续：
 * 片 0 末项 12 → 片 1 首项 13、标题编号 1 → 2、嵌套 20.1。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/3089");
mkdirSync(ART, { recursive: true });

async function bootWithSlices(
  page: Page,
  opts?: { sliceDelayMs?: number; withHeaderFooterParts?: boolean },
) {
  const slices = await buildCrossSliceNumberingSlices({
    withHeaderFooterParts: opts?.withHeaderFooterParts,
  });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content:
      `window.__biaoyue_docx_stream_manifest_override__ = ${JSON.stringify(slices.manifest)};` +
      `window.__biaoyue_docx_stream_slice_bytes__ = ${JSON.stringify({
        0: slices.slice0Base64,
        1: slices.slice1Base64,
      })};` +
      `window.__biaoyue_docx_stream_slice_delay_ms__ = ${opts?.sliceDelayMs ?? 0};` +
      `window.__biaoyue_docx_structure__ = [];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
  return slices;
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

/**
 * 按 CSS counter 语义求值每个 `docx-num-*` 段落的编号文本（与 probe-app2 同口径）：
 * :root counter-reset → 段级 counter-set → ::before counter-increment → 替换 counter()。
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
    const counters: Record<string, number> = {};
    for (const [n, v] of parseList(
      getComputedStyle(document.documentElement).counterReset,
    ))
      counters[n] = v;
    const items: Array<{
      slice: string | null;
      cls: string;
      text: string;
      resolved: string;
    }> = [];
    for (const p of Array.from(
      root.querySelectorAll<HTMLElement>("p[class*='docx-num-']"),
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
        slice: p.closest(".docx-slice")?.getAttribute("data-slice") ?? null,
        cls: p.className,
        text: (p.textContent ?? "").trim(),
        resolved,
      });
    }
    const styles = Array.from(root.querySelectorAll(".docx-styles style"));
    return {
      items,
      styleCount: styles.length,
      styleBytes: styles.map((s) => s.textContent ?? "").join("").length,
      headers: root.querySelectorAll("header").length,
      footers: root.querySelectorAll("footer").length,
    };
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

test("跨片编号：片 0 先显示 1–12，片 1 挂载后 12→13 连续（>3MB 合成夹具）", async ({
  page,
}) => {
  const slices = await bootWithSlices(page, { sliceDelayMs: 500 });
  expect(slices.totalBytes).toBeGreaterThan(3 * 1024 * 1024);
  await openDocx(page, "/Users/test/cross-slice-numbering.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toContainText("Item 12", { timeout: 30000 });
  await expect(content.locator('[data-slice="0"]')).toHaveCount(1);

  // 片 0 单独态：末项 12。
  const first = await readNumbering(page);
  expect(first).not.toBeNull();
  expect(first!.items.map((i) => i.text)).toContain("Item 12");
  expect(numberFor(first!.items, "Item 12")).toContain("12");
  await page.screenshot({ path: path.join(ART, "slice0-numbering.png") });

  // 等片 1 挂载后：12 → 13 连续，不是重启的 1。
  await expect(content.locator('[data-slice="1"]')).toHaveCount(1, {
    timeout: 15000,
  });
  await expect(content).toContainText("Nested under 20", { timeout: 15000 });

  const full = await readNumbering(page);
  expect(full).not.toBeNull();
  expect(numberFor(full!.items, "Item 12")).toContain("12");
  expect(numberFor(full!.items, "Item 13")).toContain("13");
  expect(numberFor(full!.items, "Item 20")).toContain("20");
  expect(numberFor(full!.items, "Nested under 20")).toMatch(/20.*1/);
  // 片顺序：片 0 段落在前，片 1 段落在后。
  const sliceOf = (text: string) =>
    full!.items.find((i) => i.text === text)?.slice;
  expect(sliceOf("Item 12")).toBe("0");
  expect(sliceOf("Item 13")).toBe("1");
  // 真实 Rust 切片缺 header/footer 部件：一致缺失且不报错。
  expect(full!.headers).toBe(0);
  expect(full!.footers).toBe(0);
  await expect(content.locator(".docx-error")).toHaveCount(0);
  await page.screenshot({ path: path.join(ART, "cross-slice-numbering.png") });
});

test("跨片编号：深色主题下标题编号与列表编号跨片一致（含嵌套 20.1）", async ({
  page,
}) => {
  await bootWithSlices(page);
  await openDocx(page, "/Users/test/cross-slice-numbering.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content.locator('[data-slice="1"]')).toHaveCount(1, {
    timeout: 30000,
  });
  await expect(content).toContainText("Nested under 20", { timeout: 15000 });

  const light = await readNumbering(page);
  expect(light).not.toBeNull();
  expect(numberFor(light!.items, "Chapter One")).toContain("1");
  expect(numberFor(light!.items, "Next Chapter")).toContain("2");
  expect(numberFor(light!.items, "Nested under 20")).toMatch(/20.*1/);

  const lightSurface = await page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--app-surface")
      .trim(),
  );
  // 本仓深色主题走 html.dark（tokens.css `.dark` 块），不是 data-theme。
  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_store__?.getState().setConfig({ theme: "dark" });
    document.documentElement.classList.add("dark");
  });
  await page.waitForTimeout(150);
  const darkSurface = await page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--app-surface")
      .trim(),
  );
  // 证明 .dark 样式真的生效（否则编号相等断言恒真）。
  expect(darkSurface).not.toBe(lightSurface);
  const dark = await readNumbering(page);
  expect(dark).not.toBeNull();
  expect(dark!.items.map((i) => [i.text, i.resolved])).toEqual(
    light!.items.map((i) => [i.text, i.resolved]),
  );
  await page.screenshot({
    path: path.join(ART, "cross-slice-numbering-dark.png"),
  });
});

test("页眉页脚部件存在时每片各渲染一份（边界重复，记录为已知差异）", async ({
  page,
}) => {
  await bootWithSlices(page, { withHeaderFooterParts: true });
  await openDocx(page, "/Users/test/cross-slice-numbering.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content.locator('[data-slice="1"]')).toHaveCount(1, {
    timeout: 30000,
  });
  await expect(content).toContainText("Cross-Slice Header", {
    timeout: 15000,
  });
  const state = await readNumbering(page);
  expect(state).not.toBeNull();
  // 两片各自带 header/footer 部件 → 各渲染一份（跨片边界重复）。
  expect(state!.headers).toBe(2);
  expect(state!.footers).toBe(2);
  await page.screenshot({ path: path.join(ART, "headers-with-parts.png") });
});
