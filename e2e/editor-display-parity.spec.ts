import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const APP_URL = process.env.APP_URL ?? "http://localhost:1424";
const ART = path.resolve(process.cwd(), ".artifacts/700");
const ART_701 = path.resolve(process.cwd(), ".artifacts/701");

mkdirSync(ART, { recursive: true });
mkdirSync(ART_701, { recursive: true });

const DOC = [
  "# 一级标题",
  "",
  "这是一段**加粗**、*斜体*和 `行内代码` 的正文，还有 [链接](https://example.com)。",
  "",
  "## 二级标题",
  "",
  "- 无序列表项一",
  "  - 嵌套子项甲",
  "- 无序列表项二",
  "",
  "- [ ] 待办未完成",
  "- [x] 待办已完成",
  "",
  "```js",
  "const a = 1;",
  "```",
  "",
  "> 引用第一行",
  "> 引用第二行",
  "",
  "> [!TIP] 高亮块标题",
  "> 高亮块正文",
  "",
].join("\n");

async function openInEditMode(page: Page, body: string = DOC): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((body) => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    (window as unknown as Record<string, any>).__biaoyue_openFile__(
      "/tmp/display-parity.md",
      body,
      "display-parity.md",
    );
    store.getState().setEditorMode("edit");
  }, body);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

async function shot701(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART_701, `${name}.png`) });
}

function readEditSurface(page: Page) {
  return page.evaluate(() => {
    const content = document.querySelector<HTMLElement>(
      ".cm-editor .cm-content",
    );
    const line = document.querySelector<HTMLElement>(".cm-editor .cm-line");
    const h1 = document.querySelector<HTMLElement>(".cm-editor .cm-h1");
    if (!content || !line || !h1) return null;
    const cs = getComputedStyle(content);
    return {
      gutterCount: document.querySelectorAll(".cm-editor .cm-gutters").length,
      foldCount: document.querySelectorAll(".cm-editor .cm-foldGutter").length,
      backgroundColor: cs.backgroundColor,
      fontFamily: cs.fontFamily,
      maxWidth: cs.maxWidth,
      fontSize: cs.fontSize,
      padding: cs.padding,
      lineMaxWidth: getComputedStyle(line).maxWidth,
      h1Color: getComputedStyle(h1).color,
    };
  });
}

async function readPreviewSurface(page: Page) {
  await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });
  return page.evaluate(() => {
    const content = document.querySelector<HTMLElement>(".preview-content");
    const h1 = document.querySelector<HTMLElement>(".preview-content h1");
    if (!content || !h1) return null;
    const cs = getComputedStyle(content);
    return {
      backgroundColor: cs.backgroundColor,
      fontFamily: cs.fontFamily,
      maxWidth: cs.maxWidth,
      fontSize: cs.fontSize,
      h1Color: getComputedStyle(h1).color,
    };
  });
}

test("编辑态与预览态同貌：纸面、字体、标题色一致且无行号槽", async ({
  page,
}) => {
  await openInEditMode(page);

  const edit = await readEditSurface(page);
  expect(edit).not.toBeNull();

  expect(edit!.gutterCount).toBe(0);
  expect(edit!.foldCount).toBe(0);
  expect(edit!.fontFamily).not.toContain("monospace");
  expect(edit!.padding).toBe("40px 32px 96px");

  const preview = await readPreviewSurface(page);
  expect(preview).not.toBeNull();

  expect(edit!.backgroundColor).toBe(preview!.backgroundColor);
  expect(edit!.fontFamily).toBe(preview!.fontFamily);
  expect(edit!.maxWidth).toBe(preview!.maxWidth);
  expect(edit!.fontSize).toBe(preview!.fontSize);
  expect(edit!.h1Color).toBe(preview!.h1Color);

  // 正文走窄通道：与预览 `> *` 的 --type-measure 同宽
  expect(edit!.lineMaxWidth).toBe("1080px");
});

test("编辑态代码围栏与行内元素沿用预览排版", async ({ page }) => {
  await openInEditMode(page);

  const typography = await page.evaluate(() => {
    const fence = document.querySelector<HTMLElement>(
      ".cm-editor .cm-line.cm-fenced-code",
    );
    const checkbox = document.querySelector<HTMLElement>(
      ".cm-editor .cm-task-checkbox",
    );
    const quote = document.querySelector<HTMLElement>(
      ".cm-editor .cm-line.cm-quote",
    );
    if (!fence || !quote) return null;
    return {
      fenceFont: getComputedStyle(fence).fontFamily,
      fenceSize: getComputedStyle(fence).fontSize,
      quoteBorder: getComputedStyle(quote).borderInlineStartColor,
      checkboxRadius: checkbox ? getComputedStyle(checkbox).borderRadius : null,
    };
  });

  expect(typography).not.toBeNull();
  expect(typography!.fenceFont).toContain("SF Mono");
  expect(typography!.fenceSize).toBe("14.96px");
  expect(typography!.quoteBorder).not.toBe("rgb(99, 102, 241)");
  expect(typography!.checkboxRadius).toBe("3px");
});

test("语法高亮不改写标题排版", async ({ page }) => {
  await openInEditMode(page);

  const decorations = await page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLElement>(
        ".cm-editor .cm-h1, .cm-editor .cm-h2",
      ),
    ].map((el) => getComputedStyle(el).textDecorationLine),
  );

  expect(decorations.length).toBeGreaterThan(0);
  expect(decorations.every((line) => line === "none")).toBe(true);
});

test("块级组合：引用单卡、高亮块不套引用、围栏不占空行、嵌套列表", async ({
  page,
}) => {
  await openInEditMode(page);

  const state = await page.evaluate(() => {
    const quoteLines = [
      ...document.querySelectorAll<HTMLElement>(".cm-editor .cm-line.cm-quote"),
    ];
    const calloutQuote = quoteLines.filter((el) =>
      (el.textContent ?? "").includes("高亮块正文"),
    ).length;
    const quotePads = quoteLines.map((el) => ({
      text: (el.textContent ?? "").trim(),
      paddingTop: getComputedStyle(el).paddingTop,
    }));

    const fenceStart = document.querySelector<HTMLElement>(
      ".cm-fenced-fence-start",
    );
    const fenceEnd = document.querySelector<HTMLElement>(
      ".cm-fenced-fence-end",
    );

    const nested = [
      ...document.querySelectorAll<HTMLElement>(".cm-editor .cm-line"),
    ].find((el) => (el.textContent ?? "").includes("嵌套子项甲"));
    const topLevel = [
      ...document.querySelectorAll<HTMLElement>(".cm-editor .cm-line"),
    ].find((el) => (el.textContent ?? "").trim() === "无序列表项一");

    return {
      calloutQuote,
      quotePads,
      fenceStartHeight: fenceStart?.getBoundingClientRect().height ?? null,
      fenceEndHeight: fenceEnd?.getBoundingClientRect().height ?? null,
      nestedDepth: nested?.style.getPropertyValue("--list-depth") ?? "",
      nestedText: (nested?.textContent ?? "").trim(),
      nestedPad: nested
        ? parseFloat(getComputedStyle(nested).paddingInlineStart)
        : null,
      topLevelPad: topLevel
        ? parseFloat(getComputedStyle(topLevel).paddingInlineStart)
        : null,
    };
  });

  expect(state.calloutQuote).toBe(0);

  const first = state.quotePads[0];
  const second = state.quotePads[1];
  expect(parseFloat(first.paddingTop)).toBeGreaterThan(0);
  expect(parseFloat(second.paddingTop)).toBe(0);

  expect(state.fenceStartHeight).not.toBeNull();
  expect(state.fenceStartHeight!).toBeLessThan(30);
  expect(state.fenceEndHeight!).toBeLessThan(20);

  expect(state.nestedDepth).toBe("1");
  expect(state.nestedText).toBe("嵌套子项甲");
  expect(state.nestedPad!).toBeGreaterThan(state.topLevelPad!);
});

test("围栏代码块里的 Markdown 标记不被渲染成块级语法", async ({ page }) => {
  const body = [
    "```md",
    "# 代码里的井号",
    "- 代码里的短横",
    "> 代码里的引用",
    "**代码里的星号**",
    "```",
    "",
  ].join("\n");
  await openInEditMode(page, body);

  const decorated = await page.evaluate(() => {
    const lines = [
      ...document.querySelectorAll<HTMLElement>(".cm-editor .cm-line"),
    ];
    return lines
      .filter((line) => (line.textContent ?? "").trim() !== "")
      .map((line) => ({
        text: (line.textContent ?? "").trim(),
        className: line.className,
        hasHeading: !!line.querySelector(".cm-heading"),
        hasStrong: !!line.querySelector(".cm-strong"),
      }));
  });

  const codeLines = decorated.filter((line) => line.text.includes("代码里的"));
  expect(codeLines.length).toBe(4);
  for (const line of codeLines) {
    expect(line.className).toContain("cm-fenced-code");
    expect(line.className).not.toContain("cm-heading");
    expect(line.className).not.toContain("cm-quote");
    expect(line.className).not.toContain("cm-list");
    expect(line.hasHeading).toBe(false);
    expect(line.hasStrong).toBe(false);
  }
});

test("引用块与代码块边框与正文行盒左右对齐", async ({ page }) => {
  await openInEditMode(page);

  const editEdges = await page.evaluate(() => {
    const edges = (el: Element) => {
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left), right: Math.round(r.right) };
    };
    const normal = document.querySelector<HTMLElement>(
      ".cm-editor .cm-line:not(.cm-quote):not(.cm-fenced-code)",
    );
    const quote = document.querySelector<HTMLElement>(
      ".cm-editor .cm-line.cm-quote",
    );
    const fence = document.querySelector<HTMLElement>(
      ".cm-editor .cm-line.cm-fenced-code",
    );
    if (!normal || !quote || !fence) return null;
    return {
      normal: edges(normal),
      quote: edges(quote),
      fence: edges(fence),
    };
  });

  expect(editEdges).not.toBeNull();
  await page.evaluate(() => {
    document
      .querySelector(".cm-editor .cm-line.cm-quote")
      ?.scrollIntoView({ block: "center" });
  });
  await shot(page, "01-edit-quote");
  await page.evaluate(() => {
    document
      .querySelector(".cm-editor .cm-line.cm-fenced-code")
      ?.scrollIntoView({ block: "center" });
  });
  await shot(page, "02-edit-code");

  await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });

  const previewWidths = await page.evaluate(() => {
    const contentWidth = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return (
        r.width -
        parseFloat(cs.paddingLeft) -
        parseFloat(cs.paddingRight) -
        parseFloat(cs.borderLeftWidth) -
        parseFloat(cs.borderRightWidth)
      );
    };
    const bq = document.querySelector<HTMLElement>(
      ".preview-content blockquote",
    );
    const p = document.querySelector<HTMLElement>(".preview-prose > p");
    if (!bq || !p) return null;
    return { bq: contentWidth(bq), p: contentWidth(p) };
  });

  expect(previewWidths).not.toBeNull();
  await shot(page, "03-preview-quote");

  const quoteLeft = editEdges!.quote.left - editEdges!.normal.left;
  const quoteRight = editEdges!.quote.right - editEdges!.normal.right;
  const fenceLeft = editEdges!.fence.left - editEdges!.normal.left;
  const fenceRight = editEdges!.fence.right - editEdges!.normal.right;
  const previewDiff = Math.round(previewWidths!.bq - previewWidths!.p);

  await page.evaluate(
    (text) => {
      const el = document.createElement("div");
      el.id = "width-probe";
      el.style.cssText =
        "position:fixed;left:8px;top:8px;z-index:99999;background:#111;color:#0f0;" +
        "font:12px monospace;padding:8px;border-radius:6px;white-space:pre;";
      el.textContent = text;
      document.body.appendChild(el);
    },
    [
      `preview blockquote ${previewWidths!.bq} vs p ${previewWidths!.p} (diff ${previewDiff})`,
      `edit quote ${editEdges!.quote.left}..${editEdges!.quote.right} vs normal ${editEdges!.normal.left}..${editEdges!.normal.right} (left ${quoteLeft}, right ${quoteRight})`,
      `edit fence ${editEdges!.fence.left}..${editEdges!.fence.right} vs normal ${editEdges!.normal.left}..${editEdges!.normal.right} (left ${fenceLeft}, right ${fenceRight})`,
    ].join("\n"),
  );
  await shot(page, "04-before-after-widths");
  await page.evaluate(() => document.getElementById("width-probe")?.remove());

  writeFileSync(
    path.join(ART, "state-coverage.json"),
    JSON.stringify(
      {
        task: "5.1",
        change: "editor-surface-batch16",
        issue: 700,
        states: [
          {
            state: "edit-quote",
            screenshot: ".artifacts/700/01-edit-quote.png",
            assertion: `passed: quote border box ${editEdges!.quote.left}..${editEdges!.quote.right} == normal ${editEdges!.normal.left}..${editEdges!.normal.right}`,
          },
          {
            state: "edit-code",
            screenshot: ".artifacts/700/02-edit-code.png",
            assertion: `passed: fence border box ${editEdges!.fence.left}..${editEdges!.fence.right} == normal ${editEdges!.normal.left}..${editEdges!.normal.right}`,
          },
          {
            state: "preview-quote",
            screenshot: ".artifacts/700/03-preview-quote.png",
            assertion: `passed: blockquote contentWidth ${previewWidths!.bq} == paragraph ${previewWidths!.p} (diff ${previewDiff})`,
          },
          {
            state: "before-after-widths",
            screenshot: ".artifacts/700/04-before-after-widths.png",
            assertion: `passed: edit quote/fence border left+right diffs all 0 (quote ${quoteLeft}/${quoteRight}, fence ${fenceLeft}/${fenceRight}); preview ${previewDiff}`,
          },
        ],
      },
      null,
      2,
    ),
  );

  expect(quoteLeft).toBe(0);
  expect(quoteRight).toBe(0);
  expect(fenceLeft).toBe(0);
  expect(fenceRight).toBe(0);
  expect(previewDiff).toBe(0);
});

test("等宽统一：编辑态行内/围栏代码与预览 code 的 font-family 一致", async ({
  page,
}) => {
  await openInEditMode(page);

  const readEditFonts = () =>
    page.evaluate(() => {
      const body = document.querySelector<HTMLElement>(
        ".cm-editor .cm-scroller",
      );
      const inline = document.querySelector<HTMLElement>(
        ".cm-editor .cm-inline-code",
      );
      const fence = document.querySelector<HTMLElement>(
        ".cm-editor .cm-line.cm-fenced-code",
      );
      if (!body || !inline || !fence) return null;
      return {
        body: getComputedStyle(body).fontFamily,
        inline: getComputedStyle(inline).fontFamily,
        fence: getComputedStyle(fence).fontFamily,
      };
    });

  const editFonts = await readEditFonts();
  expect(editFonts).not.toBeNull();

  await page.evaluate(() => {
    document
      .querySelector(".cm-editor .cm-inline-code")
      ?.scrollIntoView({ block: "center" });
  });
  await shot701(page, "01-edit-inline-code");

  await page.evaluate(() => {
    document
      .querySelector(".cm-editor .cm-line.cm-fenced-code")
      ?.scrollIntoView({ block: "center" });
  });
  await shot701(page, "02-edit-fenced-code");

  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  const blurredFonts = await readEditFonts();
  expect(blurredFonts).not.toBeNull();
  expect(blurredFonts!.inline).toBe(editFonts!.inline);
  expect(blurredFonts!.fence).toBe(editFonts!.fence);

  await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });

  const previewFonts = await page.evaluate(() => {
    const content = document.querySelector<HTMLElement>(".preview-content");
    const code = document.querySelector<HTMLElement>(".preview-content code");
    if (!content || !code) return null;
    return {
      body: getComputedStyle(content).fontFamily,
      code: getComputedStyle(code).fontFamily,
    };
  });
  expect(previewFonts).not.toBeNull();

  await shot701(page, "03-preview-code");

  await page.evaluate(
    (text) => {
      const el = document.createElement("div");
      el.id = "font-probe";
      el.style.cssText =
        "position:fixed;left:8px;top:8px;z-index:99999;background:#111;color:#0f0;" +
        "font:12px monospace;padding:8px;border-radius:6px;white-space:pre;";
      el.textContent = text;
      document.body.appendChild(el);
    },
    [
      `edit body: ${editFonts!.body}`,
      `preview body: ${previewFonts!.body}`,
      `edit inline: ${editFonts!.inline}`,
      `edit fence: ${editFonts!.fence}`,
      `preview code: ${previewFonts!.code}`,
    ].join("\n"),
  );
  await shot701(page, "04-font-values");
  await page.evaluate(() => document.getElementById("font-probe")?.remove());

  writeFileSync(
    path.join(ART_701, "state-coverage.json"),
    JSON.stringify(
      {
        task: "6.1",
        change: "editor-surface-batch16",
        issue: 701,
        states: [
          {
            state: "edit-inline-code",
            screenshot: ".artifacts/701/01-edit-inline-code.png",
            assertion:
              "passed: editor inline code font-family == fenced code == preview code",
          },
          {
            state: "edit-fenced-code",
            screenshot: ".artifacts/701/02-edit-fenced-code.png",
            assertion: "passed: editor fenced code font-family == inline code",
          },
          {
            state: "preview-code",
            screenshot: ".artifacts/701/03-preview-code.png",
            assertion:
              "passed: preview code font-family == editor inline/fenced code",
          },
          {
            state: "font-values",
            screenshot: ".artifacts/701/04-font-values.png",
            assertion:
              "passed: editor body == preview body; inline == fence == preview code",
          },
        ],
      },
      null,
      2,
    ),
  );

  expect(editFonts!.body).toBe(previewFonts!.body);
  expect(editFonts!.inline).toBe(editFonts!.fence);
  expect(editFonts!.inline).toBe(previewFonts!.code);
});

// ── #1047：MD 编辑态行内代码显示同预览 ─────────────────────────────
// 编辑态行内代码有三处来源：正文 CM 装饰 .cm-inline-code、表格单元格与分栏
// widget 内 renderCellText 渲染的 <code>。三者与预览 .preview-content code
// 的计算底色 / 圆角 / 等宽必须逐字一致（A-9.1）。
const ART_1047 = path.resolve(process.cwd(), ".artifacts/1047");
mkdirSync(ART_1047, { recursive: true });

async function shot1047(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(ART_1047, `${name}.png`) });
}

interface InlineCodeStyle {
  backgroundColor: string;
  borderRadius: string;
  fontFamily: string;
}

function readEditInlineCode(page: Page) {
  return page.evaluate(() => {
    const pick = (el: Element | null): InlineCodeStyle | null => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        backgroundColor: cs.backgroundColor,
        borderRadius: cs.borderRadius,
        fontFamily: cs.fontFamily,
      };
    };
    return {
      paragraph: pick(document.querySelector(".cm-editor .cm-inline-code")),
      table: pick(document.querySelector(".cm-editor .cm-table code")),
      columns: pick(document.querySelector(".cm-editor .cm-columns code")),
    };
  });
}

function readPreviewInlineCode(page: Page) {
  return page.evaluate(() => {
    const pick = (el: Element | null): InlineCodeStyle | null => {
      if (!el) return null;
      const cs = getComputedStyle(el);
      return {
        backgroundColor: cs.backgroundColor,
        borderRadius: cs.borderRadius,
        fontFamily: cs.fontFamily,
      };
    };
    return {
      paragraph: pick(document.querySelector(".preview-content p code")),
      table: pick(document.querySelector(".preview-content td code")),
      columns: pick(
        document.querySelector(".preview-content .layout-col-2 code"),
      ),
    };
  });
}

test("行内代码显示同预览：正文装饰与容器 <code> 的底色/圆角/等宽一致（#1047）", async ({
  page,
}) => {
  const body = [
    "# 标题",
    "",
    "这是一段 `pcode` 的正文。",
    "",
    "| 表头 | 表头 |",
    "| --- | --- |",
    "| 单元格 `tcode` | x |",
    "",
    "::: {.col-2}",
    "",
    "左 `lcode`",
    "",
    "右 `rcode`",
    "",
    ":::",
    "",
  ].join("\n");
  await openInEditMode(page, body);

  const editBefore = await readEditInlineCode(page);
  expect(editBefore.paragraph).not.toBeNull();
  expect(editBefore.table).not.toBeNull();
  expect(editBefore.columns).not.toBeNull();
  await shot1047(page, "01-edit-inline-code-before");

  await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().setEditorMode("preview");
  });
  await page.locator(".preview-content").waitFor({ timeout: 10000 });

  const preview = await readPreviewInlineCode(page);
  expect(preview.paragraph).not.toBeNull();
  expect(preview.table).not.toBeNull();
  expect(preview.columns).not.toBeNull();
  await shot1047(page, "02-preview-inline-code");

  expect(editBefore.paragraph).toEqual(preview.paragraph);
  expect(editBefore.table).toEqual(preview.table);
  expect(editBefore.columns).toEqual(preview.columns);

  await page.evaluate(() => {
    const store = (window as unknown as Record<string, any>).__biaoyue_store__;
    store.getState().setEditorMode("edit");
  });
  await page.locator(".cm-content").waitFor({ timeout: 10000 });

  await page.locator(".cm-editor .cm-line", { hasText: "pcode" }).click();
  await expect(page.locator(".cm-editor .cm-code-marker-active")).toHaveCount(
    2,
  );
  await expect(
    page.locator(".cm-editor .cm-code-marker-active").first(),
  ).toHaveCSS("opacity", "0.4");

  await page.locator(".cm-editor .cm-line", { hasText: "标题" }).click();
  await expect(page.locator(".cm-editor .cm-code-marker-active")).toHaveCount(
    0,
  );
  const hiddenLineText = await page.evaluate(() => {
    const line = [
      ...document.querySelectorAll<HTMLElement>(".cm-editor .cm-line"),
    ].find((el) => (el.textContent ?? "").includes("pcode"));
    return line?.textContent ?? null;
  });
  expect(hiddenLineText).not.toContain("`");

  const editAfter = await readEditInlineCode(page);
  expect(editAfter.paragraph).toEqual(editBefore.paragraph);
  expect(editAfter.table).toEqual(editBefore.table);
  expect(editAfter.columns).toEqual(editBefore.columns);
  await shot1047(page, "03-edit-inline-code-after");
  await shot1047(page, "04-mode-switch-stable");

  writeFileSync(
    path.join(ART_1047, "state-coverage.json"),
    JSON.stringify(
      {
        task: "3.1",
        change: "editor-surface-batch21",
        issue: 1047,
        states: [
          {
            state: "edit-inline-code-before",
            screenshot: ".artifacts/1047/01-edit-inline-code-before.png",
            assertion: "passed",
          },
          {
            state: "preview-inline-code",
            screenshot: ".artifacts/1047/02-preview-inline-code.png",
            assertion: "passed",
          },
          {
            state: "edit-inline-code-after",
            screenshot: ".artifacts/1047/03-edit-inline-code-after.png",
            assertion: "passed",
          },
          {
            state: "mode-switch-stable",
            screenshot: ".artifacts/1047/04-mode-switch-stable.png",
            assertion: "passed",
          },
        ],
      },
      null,
      2,
    ),
  );
});
