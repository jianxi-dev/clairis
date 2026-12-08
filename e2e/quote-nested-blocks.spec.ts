import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { mkdirSync } from "node:fs";

/**
 * 引用块编辑态支持代码块与表格（#2275 / change quote-nested-blocks 1.1）。
 *
 * 引用块（`> `）升级为容器 widget：显示态复用 `renderBlockDom`，引用内的围栏
 * 代码块渲染成代码卡片、管道表格渲染成真正的 `<table>`；点击正文进嵌套 CM6
 * 就地编辑，源码可见可编辑。
 *
 * 本文件只断言用户可见/可测的结果：DOM 结构、计算样式、源码文本往返。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2275");

mkdirSync(path.join(ART, "before"), { recursive: true });
mkdirSync(path.join(ART, "after"), { recursive: true });

const SOURCE = [
  "> 引用前言",
  ">",
  "> ```js",
  "> const a = 1;",
  "> ```",
  ">",
  "> | 列A | 列B |",
  "> | --- | --- |",
  "> | 甲 | 乙 |",
  ">",
  "> 引用结尾",
  "",
  "普通段落",
].join("\n");

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
});

async function openQuoteDoc(page: Page, content: string = SOURCE) {
  await page.evaluate((body) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/quote-nested.md",
      body,
      "quote-nested.md",
    );
  }, content);
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit")
    await modeBtn.click();
  const editor = page.locator(".cm-content");
  await editor.waitFor({ state: "visible", timeout: 10000 });
  return editor;
}

async function getSource(page: Page): Promise<string> {
  return page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    const s = store.getState();
    return s.tabs[s.activeTabId]?.content as string;
  });
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

test("引用容器：编辑态渲染一张引用卡片，内含代码卡片与真正的表格", async ({
  page,
}) => {
  await openQuoteDoc(page);
  await shot(page, "before/01-edit-initial");

  const state = await page.evaluate(() => {
    const quote = document.querySelector<HTMLElement>(".cm-quote-container");
    if (!quote) {
      return {
        found: false,
        fenced: document.querySelectorAll(".cm-fenced-code").length,
        tables: document.querySelectorAll("table").length,
        text: document.querySelector(".cm-content")?.textContent ?? "",
      };
    }
    const fenced = quote.querySelectorAll(".cm-fenced-code").length;
    const tables = quote.querySelectorAll("table").length;
    return {
      found: true,
      fenced,
      tables,
      text: quote.textContent ?? "",
      quoteCount: document.querySelectorAll(".cm-quote-container").length,
    };
  });

  // 红：现状引用块是行装饰，代码块/表格不在引用容器内渲染。
  expect(state.found).toBe(true);
  expect(state.fenced).toBeGreaterThanOrEqual(1);
  expect(state.tables).toBe(1);
  expect(state.text).toContain("const a = 1;");
  expect(state.text).not.toContain("| 列A | 列B |");
  expect(state.text).not.toContain("```");
});

test("引用容器内代码块带语言标注，表格单元格可点击编辑", async ({
  page,
}) => {
  await openQuoteDoc(page);

  const lang = await page.evaluate(() => {
    const quote = document.querySelector<HTMLElement>(".cm-quote-container");
    const el = quote?.querySelector<HTMLElement>(".cm-fenced-code-language");
    return el?.textContent ?? null;
  });
  expect(lang).toContain("js");

  // 显示态表格是只读 `<table>`（与标注内表格同能力）：点表格进嵌套编辑，
  // 表格渲染成可编辑的 `cm-table`，单元格输入层出现并可改，提交后源码写回。
  const cell = page.locator(".cm-quote-container table td").first();
  await expect(cell).toBeVisible();
  await cell.click();

  const nestedCell = page.locator(
    ".cm-quote-container .cm-table td",
  ).first();
  await expect(nestedCell).toBeVisible();
  await nestedCell.click();
  const input = page.locator(".cm-quote-container .cm-table-cell-input");
  await expect(input).toBeVisible();
  await input.fill("甲改");
  await page.keyboard.press("Enter");
  await page.locator(".cm-line").filter({ hasText: "普通段落" }).click();
  await expect(page.locator('[data-testid="cm-quote-editor"]')).toHaveCount(0);

  const src = await getSource(page);
  expect(src).toContain("| 甲改 | 乙 |");
});

test("点击引用正文进嵌套编辑：源码可见可编辑，退出后回到卡片态", async ({
  page,
}) => {
  await openQuoteDoc(page);

  const body = page.locator(".cm-quote-container .cm-quote-body");
  await expect(body).toBeVisible();
  await body.click();

  const nested = page.locator('[data-testid="cm-quote-editor"]').first();
  await expect(nested).toBeVisible();
  await expect(nested.locator(".cm-editor")).toHaveCount(1);

  // 光标进入引用内代码块后，源码可见可编辑：代码文本在，语言标签在，
  // 且可直接键入（活跃态不塌缩成卡片）。
  const codeLine = nested.locator(".cm-line").filter({ hasText: "const a = 1;" });
  await expect(codeLine).toBeVisible();
  await codeLine.click();
  await expect(nested.locator(".cm-fenced-code-language")).toHaveText("js");
  await page.keyboard.type("// x");
  const edited = await nested.locator(".cm-content").textContent();
  expect(edited).toContain("const a = 1;");

  // 表格按标注内同能力渲染成真正的 table（管道符不进文本）。
  const nestedText = await nested.locator(".cm-content").textContent();
  expect(nestedText).toContain("const a = 1;");
  expect(nestedText).toContain("列A");
  expect(nestedText).not.toContain("| 列A | 列B |");

  // 编辑代码文本后点卡片外（普通段落）失焦提交，源码写回、卡片态恢复。
  await page.keyboard.press("Control+End");
  await page.keyboard.type(" ");
  await page.locator(".cm-line").filter({ hasText: "普通段落" }).click();

  await expect(nested).toHaveCount(0);
  const src = await getSource(page);
  expect(src).toContain("const a = 1;/");
  expect(src).toContain("引用结尾");
});

test("预览态引用块保持现状（marked 原生递归渲染）", async ({ page }) => {
  await openQuoteDoc(page);
  await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await shot(page, "after/04-preview");

  const preview = await page.evaluate(() => {
    const content = document.querySelector<HTMLElement>(".preview-content");
    return {
      tables: content?.querySelectorAll("table").length ?? 0,
      pre: content?.querySelectorAll("pre").length ?? 0,
      text: content?.textContent ?? "",
    };
  });
  expect(preview.tables).toBe(1);
  expect(preview.pre).toBe(1);
  expect(preview.text).toContain("const a = 1;");
});

test("引用块编辑态与预览态左右缘差 ≤ 2px", async ({ page }) => {
  await openQuoteDoc(page);
  const edges = async () =>
    page.evaluate(() => {
      const el = document.querySelector(".cm-quote-container");
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right };
    });
  const edit = await edges();
  expect(edit).not.toBeNull();

  await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  const preview = await page.evaluate(() => {
    const el = document.querySelector(".preview-content blockquote");
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right };
  });
  expect(preview).not.toBeNull();
  expect(Math.abs(edit!.left - preview!.left)).toBeLessThanOrEqual(2);
  expect(Math.abs(edit!.right - preview!.right)).toBeLessThanOrEqual(2);
});

test("既有能力不回归：引用内列表与媒体仍在容器内渲染", async ({
  page,
}) => {
  const body = [
    "> 引用前言",
    ">",
    "> - 列表项一",
    ">   - 嵌套子项",
    "> - 列表项二",
    ">",
    "> ![图](media://img.png)",
    "",
  ].join("\n");
  await openQuoteDoc(page, body);

  const state = await page.evaluate(() => {
    const quote = document.querySelector<HTMLElement>(".cm-quote-container");
    return {
      found: !!quote,
      lists: quote?.querySelectorAll(".cm-list").length ?? 0,
      media: quote?.querySelectorAll(".cm-media-widget, img").length ?? 0,
      text: quote?.textContent ?? "",
    };
  });
  expect(state.found).toBe(true);
  expect(state.lists).toBeGreaterThanOrEqual(2);
  expect(state.media).toBeGreaterThanOrEqual(1);
  expect(state.text).not.toContain("- 列表项一");
});

test("引用容器：编辑态内 `::: {.col-2}` 渲染成分栏容器，`:::` 不进文本", async ({
  page,
}) => {
  const body = [
    "> 引用前言",
    ">",
    "> ::: {.col-2}",
    "> 左栏内容",
    ">",
    "> 右栏内容",
    "> :::",
    ">",
    "> 引用结尾",
    "",
    "普通段落",
  ].join("\n");
  await openQuoteDoc(page, body);
  await shot(page, "after/05-quote-columns");

  const state = await page.evaluate(() => {
    const quote = document.querySelector<HTMLElement>(".cm-quote-container");
    const columns = quote?.querySelector<HTMLElement>(".cm-columns");
    return {
      quoteFound: !!quote,
      columnsFound: !!columns,
      count: columns?.classList.contains("cm-columns-2") ?? false,
      columnCount: columns?.querySelectorAll(".cm-column").length ?? 0,
      left: columns?.querySelector('.cm-column[data-col="0"]')?.textContent ?? "",
      right:
        columns?.querySelector('.cm-column[data-col="1"]')?.textContent ?? "",
      quoteText: quote?.textContent ?? "",
    };
  });

  expect(state.quoteFound).toBe(true);
  expect(state.columnsFound).toBe(true);
  expect(state.count).toBe(true);
  expect(state.columnCount).toBe(2);
  expect(state.left).toContain("左栏内容");
  expect(state.right).toContain("右栏内容");
  expect(state.quoteText).not.toContain(":::");
  expect(state.quoteText).not.toContain("{.col-2}");
});

test("引用内分栏：点击进嵌套编辑后源码可见可编辑，提交写回", async ({
  page,
}) => {
  const body = [
    "> 引用前言",
    ">",
    "> ::: {.col-2}",
    "> 左栏内容",
    ">",
    "> 右栏内容",
    "> :::",
    ">",
    "> 引用结尾",
    "",
    "普通段落",
  ].join("\n");
  await openQuoteDoc(page, body);

  await page.locator(".cm-quote-container .cm-quote-body").click();
  const nested = page.locator('[data-testid="cm-quote-editor"]').first();
  await expect(nested).toBeVisible();
  await shot(page, "after/06-quote-columns-nested");

  // 嵌套视图里分栏由 createColumnsDecorations 接管，仍是两栏布局。
  const nestedState = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(
      '[data-testid="cm-quote-editor"]',
    );
    const columns = root?.querySelector<HTMLElement>(".cm-columns");
    return {
      found: !!columns,
      columnCount: columns?.querySelectorAll(".cm-column").length ?? 0,
      text: root?.textContent ?? "",
    };
  });
  expect(nestedState.found).toBe(true);
  expect(nestedState.columnCount).toBe(2);
  expect(nestedState.text).not.toContain(":::");

  // 在引用结尾行尾追加一个空格（制造可观测的写回），再点容器外提交。
  const lastLine = nested.locator(".cm-line").filter({ hasText: "引用结尾" });
  await lastLine.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" ");
  await page.locator(".cm-line").filter({ hasText: "普通段落" }).click();
  await expect(nested).toHaveCount(0);

  const src = await getSource(page);
  expect(src).toContain("::: {.col-2}");
  expect(src).toContain("> 引用结尾 ");
});

test("引用内未闭合分栏围栏回落普通行，不出半渲染容器", async ({
  page,
}) => {
  const body = ["> 引用前言", ">", "> ::: {.col-2}", "> 左栏内容", "> 引用结尾", ""].join(
    "\n",
  );
  await openQuoteDoc(page, body);

  const state = await page.evaluate(() => {
    const quote = document.querySelector<HTMLElement>(".cm-quote-container");
    return {
      columns: quote?.querySelectorAll(".cm-columns").length ?? 0,
      text: quote?.textContent ?? "",
    };
  });
  expect(state.columns).toBe(0);
  expect(state.text).toContain("::: {.col-2}");
});
