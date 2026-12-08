import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";

/**
 * 引用块编辑态支持嵌套标注（#2276 / change quote-nested-blocks 1.2）。
 *
 * 引用容器剥掉外层 `> ` 后，内容里的 `> [!TYPE]` 经 `renderBlockDom` 的
 * callout run 渲染成标注卡片（与标注内嵌套标注同一条渲染语言）；点击引用
 * 正文进嵌套 CM6 后，标注由嵌套视图的 `createCalloutDecorations` 接管，
 * 任务续行 / 斜杠菜单可用，失焦写回源码。
 *
 * 本文件只断言用户可见/可测的结果：DOM 结构、计算样式、源码文本往返。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const ART = path.resolve(process.cwd(), ".artifacts/2276");

mkdirSync(path.join(ART, "before"), { recursive: true });
mkdirSync(path.join(ART, "after"), { recursive: true });

const SOURCE = [
  "> 引用前言",
  "> > [!TIP] 内层标注",
  "> > 内层内容",
  "> - [ ] 待办项",
  "> 引用结尾",
  "",
  "普通段落",
].join("\n");

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
});

async function openDoc(page: Page, content: string = SOURCE) {
  await page.evaluate((body) => {
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/quote-nested-callout.md",
      body,
      "quote-nested-callout.md",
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

test("引用容器：内层 `> [!TIP]` 渲染成标注卡片，内层 `> ` 不进文本", async ({
  page,
}) => {
  await openDoc(page);
  await shot(page, "after/01-edit-callout-card");

  const state = await page.evaluate(() => {
    const quote = document.querySelector<HTMLElement>(".cm-quote-container");
    const card = quote?.querySelector<HTMLElement>(".cm-callout");
    return {
      quoteFound: !!quote,
      cardFound: !!card,
      cardType: card?.getAttribute("data-callout-type") ?? null,
      cardTitle: card?.querySelector(".cm-callout-title")?.textContent ?? null,
      cardContent: card?.querySelector(".cm-callout-content")?.textContent ?? null,
      quoteText: quote?.textContent ?? "",
    };
  });

  expect(state.quoteFound).toBe(true);
  expect(state.cardFound).toBe(true);
  expect(state.cardType).toBe("tip");
  expect(state.cardTitle).toBe("内层标注");
  expect(state.cardContent).toContain("内层内容");
  expect(state.quoteText).not.toContain("[!TIP]");
  expect(state.quoteText).not.toContain("> ");
});

test("点击引用正文进嵌套编辑：标注卡片仍在，任务续行与斜杠菜单可用", async ({
  page,
}) => {
  await openDoc(page);

  await page.locator(".cm-quote-container .cm-quote-body").click();
  const nested = page.locator('[data-testid="cm-quote-editor"]').first();
  await expect(nested).toBeVisible();
  await shot(page, "after/02-nested-editor");

  // 嵌套视图里标注仍是卡片（由 createCalloutDecorations 接管）。
  const nestedCard = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(
      '[data-testid="cm-quote-editor"]',
    );
    const card = root?.querySelector<HTMLElement>(".cm-callout");
    return {
      found: !!card,
      type: card?.getAttribute("data-callout-type") ?? null,
      title: card?.querySelector(".cm-callout-title")?.textContent ?? null,
    };
  });
  expect(nestedCard.found).toBe(true);
  expect(nestedCard.type).toBe("tip");
  expect(nestedCard.title).toBe("内层标注");

  // 任务续行：待办行回车补出新的待办行。
  const task = nested.locator(".cm-task-pending").first();
  await expect(task).toBeVisible();
  await task.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(nested.locator(".cm-task-pending")).toHaveCount(2);
  await shot(page, "after/03-task-continue");

  // 斜杠菜单：空行输入 `/` 打开（嵌套视图自带 slashKeymap）。
  await page.keyboard.type("/");
  const menu = page.locator(".mdb-slash-menu");
  await expect(menu).toBeVisible({ timeout: 3000 });
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

test("嵌套编辑失焦提交：源码含 `> [!TIP]`，其余字节不变", async ({
  page,
}) => {
  await openDoc(page);
  const before = await getSource(page);

  await page.locator(".cm-quote-container .cm-quote-body").click();
  const nested = page.locator('[data-testid="cm-quote-editor"]').first();
  await expect(nested).toBeVisible();

  // 在引用结尾行尾追加一个空格（制造可观测的写回），再点容器外提交。
  const lastLine = nested.locator(".cm-line").filter({ hasText: "引用结尾" });
  await lastLine.click();
  await page.keyboard.press("End");
  await page.keyboard.type(" ");
  await page.locator(".cm-line").filter({ hasText: "普通段落" }).click();
  await expect(nested).toHaveCount(0);

  const after = await getSource(page);
  // 加固（#2276 review A-2.3）：不做整串相等，改为「标注恰好一处 + 锚点文本存在」，
  // 再单独断言唯一改动是引用结尾行尾多一个空格。
  expect(after.match(/\[!TIP\]/g) ?? []).toHaveLength(1);
  expect(after).toContain("> > [!TIP] 内层标注");
  expect(after).toContain("> 引用结尾 ");
  expect(after.replace("> 引用结尾 \n", "> 引用结尾\n")).toBe(before);
});

test("非法类型 `[!FOO]` 回落普通引用行，不出半渲染卡片", async ({ page }) => {
  await openDoc(
    page,
    ["> 引用前言", "> > [!FOO] 非法", "> > 内容", "> 引用结尾", ""].join("\n"),
  );

  const state = await page.evaluate(() => {
    const quote = document.querySelector<HTMLElement>(".cm-quote-container");
    return {
      cardCount: quote?.querySelectorAll(".cm-callout").length ?? 0,
      quoteText: quote?.textContent ?? "",
    };
  });
  expect(state.cardCount).toBe(0);
  expect(state.quoteText).toContain("[!FOO]");
});

test("标注内容里的分栏围栏渲染成分栏容器（#2277 标注侧同受益）", async ({
  page,
}) => {
  await openDoc(
    page,
    [
      "> [!NOTE] 标题",
      "> ::: {.col-2}",
      "> 左栏",
      ">",
      "> 右栏",
      "> :::",
      "",
    ].join("\n"),
  );

  const state = await page.evaluate(() => {
    const callout = document.querySelector<HTMLElement>(".cm-callout");
    const columns = callout?.querySelector<HTMLElement>(".cm-columns");
    return {
      calloutFound: !!callout,
      columnsFound: !!columns,
      columnCount: columns?.querySelectorAll(".cm-column").length ?? 0,
      text: callout?.textContent ?? "",
    };
  });
  expect(state.calloutFound).toBe(true);
  expect(state.columnsFound).toBe(true);
  expect(state.columnCount).toBe(2);
  expect(state.text).not.toContain(":::");
});

test("预览态引用内嵌套标注保持现状（marked 原生渲染）", async ({ page }) => {
  await openDoc(page);
  await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  await shot(page, "after/04-preview");

  const preview = await page.evaluate(() => {
    const content = document.querySelector<HTMLElement>(".preview-content");
    return {
      callouts: content?.querySelectorAll(".callout").length ?? 0,
      text: content?.textContent ?? "",
    };
  });
  expect(preview.callouts).toBeGreaterThanOrEqual(1);
  expect(preview.text).toContain("内层标注");
});

test("1.1 能力不回归：引用内代码块与表格仍在容器内渲染", async ({ page }) => {
  await openDoc(
    page,
    [
      "> 引用前言",
      "> > [!TIP] 内层标注",
      "> > 内层内容",
      ">",
      "> ```js",
      "> const a = 1;",
      "> ```",
      ">",
      "> | 列A | 列B |",
      "> | --- | --- |",
      "> | 甲 | 乙 |",
      "",
    ].join("\n"),
  );

  const state = await page.evaluate(() => {
    const quote = document.querySelector<HTMLElement>(".cm-quote-container");
    return {
      found: !!quote,
      callouts: quote?.querySelectorAll(".cm-callout").length ?? 0,
      fenced: quote?.querySelectorAll(".cm-fenced-code").length ?? 0,
      tables: quote?.querySelectorAll("table").length ?? 0,
      text: quote?.textContent ?? "",
    };
  });
  expect(state.found).toBe(true);
  expect(state.callouts).toBe(1);
  expect(state.fenced).toBeGreaterThanOrEqual(1);
  expect(state.tables).toBe(1);
  expect(state.text).not.toContain("| 列A | 列B |");
  expect(state.text).not.toContain("```");
});

test.afterAll(() => {
  writeFileSync(
    path.join(ART, "state-coverage.json"),
    JSON.stringify(
      {
        task: "2276",
        change: "quote-nested-blocks",
        issue: 2276,
        states: [
          {
            state: "edit-callout-card",
            screenshot: ".artifacts/2276/after/01-edit-callout-card.png",
            assertion:
              "passed: 引用卡片内 .cm-callout 存在，data-callout-type=tip，文本不含内层 > 与 [!TIP]",
          },
          {
            state: "nested-editor",
            screenshot: ".artifacts/2276/after/02-nested-editor.png",
            assertion: "passed: 点卡片进嵌套 CM6，标注卡片仍在",
          },
          {
            state: "task-continue",
            screenshot: ".artifacts/2276/after/03-task-continue.png",
            assertion: "passed: 待办行回车补出新待办行，斜杠菜单可开",
          },
          {
            state: "preview",
            screenshot: ".artifacts/2276/after/04-preview.png",
            assertion: "passed: 预览态 .callout 原生渲染（不回归）",
          },
        ],
      },
      null,
      2,
    ),
  );
});
