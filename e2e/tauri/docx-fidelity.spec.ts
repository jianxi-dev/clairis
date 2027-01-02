import { test, expect, type Page } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expectNoModeToggleInMenu } from "../helpers/pane-mode";

/**
 * DOCX 视觉层保真（format-fidelity-a 票 2.3 / #2794）。
 *
 * 四态：打开 → 渲染 → 损坏 → 不可保存。断言计算样式 / 几何 / 文本
 * （QG-4：禁止「元素存在」型断言）。夹具为真实 sample-fidelity.docx 字节
 * （mock 桥返回 base64）+ Rust read_docx_structure_document 结构快照。
 *
 * 锚点：A-5.1 多级编号字形、A-5.2 远程请求 0、A-5.3 嵌入图 naturalWidth>0、
 * A-5.4 页眉页脚可读、A-3.1 锚点写入 14 / 去重 14。
 */

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

declare const document: Document;
const ART = path.resolve(process.cwd(), ".artifacts/2794");
const ART_3006 = path.resolve(process.cwd(), ".artifacts/3006");
const STRUCTURE = JSON.parse(
  readFileSync(
    path.resolve(
      process.cwd(),
      "e2e/fixtures/viewers/sample-fidelity.docx.structure.json",
    ),
    "utf8",
  ),
) as Array<{ blockKey: string }>;

mkdirSync(ART, { recursive: true });
mkdirSync(ART_3006, { recursive: true });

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

test("打开 → 渲染：编号字形 / 字号差异 / 合并单元格 / 页眉页脚（计算样式 + 几何 + 文本）", async ({
  page,
}) => {
  await boot(page);
  await openDocx(page, "/Users/test/sample-fidelity.docx");

  const content = page.getByTestId("docx-viewer-content");
  await expect(content).toHaveCount(1);
  await expect(content).toContainText("Sample Fidelity Document");

  // ── 编号字形（A-5.1）：编号段落由 docx-preview 生成 p.docx-num-{numId}-{ilvl}，
  //    编号字形由生成的 CSS（:before content counter）驱动，非 list-style-type。
  const numbering = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    const numP = root.querySelector(
      "p[class*='docx-num-']",
    ) as HTMLElement | null;
    // docx-preview 的 <style> 写在 .docx-styles 容器里（不在 root 的 style 查询范围内
    // 若只查 root > style；这里查整个 root 子树）。
    const styleEls = Array.from(root.querySelectorAll("style"));
    const cssText = styleEls.map((s) => s.textContent ?? "").join("\n");
    const numRules = cssText.split("\n").filter((l) => l.includes("docx-num-"));
    return {
      hasNumParagraph: numP !== null,
      numClass: numP?.className ?? null,
      numRuleCount: numRules.length,
      hasCounterContent: /counter\(/.test(cssText),
      styleCount: styleEls.length,
    };
  });
  expect(numbering.styleCount).toBeGreaterThan(0);
  expect(numbering.hasNumParagraph).toBe(true);
  expect(numbering.numClass).toMatch(/docx-num-\d+-\d+/);
  expect(numbering.numRuleCount).toBeGreaterThan(0);
  expect(numbering.hasCounterContent).toBe(true);

  // ── 字号差异可辨（A-5.1）：12pt 与 18pt 段落的 run（span）computed fontSize 不同。
  //    OOXML 的 <w:sz> 在 run 属性上，docx-preview 把它写到 run 的 span 样式。
  const sizes = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    const sizeOf = (t: string) => {
      const p = Array.from(root.querySelectorAll("p")).find((el) =>
        (el.textContent ?? "").includes(t),
      ) as HTMLElement | undefined;
      if (!p) return null;
      const run = p.querySelector("span") as HTMLElement | null;
      const target = run && run.textContent?.includes(t) ? run : p;
      return getComputedStyle(target).fontSize;
    };
    return {
      twelve: sizeOf("Size twelve body text"),
      eighteen: sizeOf("Size eighteen body text"),
    };
  });
  expect(sizes.twelve).not.toBeNull();
  expect(sizes.eighteen).not.toBeNull();
  expect(parseFloat(sizes.eighteen!)).toBeGreaterThan(
    parseFloat(sizes.twelve!),
  );

  // ── 表格存在且合并单元格 colspan / rowspan（几何）。
  const table = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    const table = root.querySelector("table");
    const spans = Array.from(root.querySelectorAll("td")).filter(
      (td) => td.getAttribute("colspan") || td.getAttribute("rowspan"),
    );
    return {
      hasTable: table !== null,
      colspan:
        spans
          .find((td) => td.getAttribute("colspan"))
          ?.getAttribute("colspan") ?? null,
      rowspan:
        spans
          .find((td) => td.getAttribute("rowspan"))
          ?.getAttribute("rowspan") ?? null,
      mergedHeaderText: (table?.textContent ?? "").includes(
        "Merged header across three columns",
      ),
    };
  });
  expect(table.hasTable).toBe(true);
  expect(table.colspan).toBe("3");
  expect(table.rowspan).toBe("2");
  expect(table.mergedHeaderText).toBe(true);

  // ── 页眉 / 页脚可读（A-5.4）。
  await expect(content).toContainText("Fidelity Fixture Header");
  await expect(content).toContainText("Confidential draft");

  // ── 锚点（A-3.1）：写入 14 / 去重 14，且与结构快照逐块一致。
  const anchors = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    return Array.from(root.querySelectorAll("[data-biaoyue-anchor]")).map(
      (el) => el.getAttribute("data-biaoyue-anchor"),
    );
  });
  expect(anchors).toHaveLength(STRUCTURE.length);
  expect(new Set(anchors).size).toBe(STRUCTURE.length);
  expect(anchors).toEqual(STRUCTURE.map((u) => u.blockKey));

  await page.screenshot({ path: `${ART}/01-docx-fidelity.png` });
});

test("深色主题下标题取 --app-text-strong，与正文色不同（#3006）", async ({
  page,
}) => {
  await boot(page);
  await openDocx(page, "/Users/test/sample-fidelity.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
  );

  await page.evaluate(() => {
    const win = window as unknown as Record<string, any>;
    win.__biaoyue_editor_store__.getState().setConfig({ theme: "dark" });
    document.documentElement.classList.add("dark");
  });
  await page.waitForTimeout(150);

  const colors = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    const heading = Array.from(root.querySelectorAll("p")).find((el) =>
      (el.textContent ?? "").includes("Sample Fidelity Document"),
    ) as HTMLElement | undefined;
    const headingRuns = heading
      ? Array.from(heading.querySelectorAll("[data-docx-heading]"))
      : [];
    const body = Array.from(root.querySelectorAll("p")).find((el) =>
      (el.textContent ?? "").includes("Synthetic fixture"),
    ) as HTMLElement | undefined;
    const bodyRun = body?.querySelector("span") as HTMLElement | null;
    return {
      headingAttr: heading?.getAttribute("data-docx-heading") ?? null,
      headingRunAttrs: headingRuns.map((el) =>
        el.getAttribute("data-docx-heading"),
      ),
      headingColor: heading ? getComputedStyle(heading).color : null,
      headingRunCount: headingRuns.length,
      headingRunTagNames: headingRuns.map((el) => el.tagName),
      headingRunInline: headingRuns.map((el) => el.getAttribute("style")),
      bodyAttr: body?.getAttribute("data-docx-heading") ?? null,
      bodyRunAttr: bodyRun?.getAttribute("data-docx-heading") ?? null,
      bodyColor: body ? getComputedStyle(body).color : null,
      bodyRunColor: bodyRun ? getComputedStyle(bodyRun).color : null,
      strongToken: (() => {
        const probe = document.createElement("span");
        probe.style.color = "var(--app-text-strong)";
        document.documentElement.append(probe);
        const resolved = getComputedStyle(probe).color;
        probe.remove();
        return resolved || null;
      })(),
    };
  });
  expect(colors.headingAttr).toBe("true");
  expect(colors.headingRunCount).toBe(1);
  expect(colors.headingRunTagNames).toEqual(["SPAN"]);
  expect(colors.headingRunAttrs).toEqual(["true"]);
  expect(colors.bodyAttr).toBeNull();
  expect(colors.bodyRunAttr).toBeNull();
  expect(colors.headingColor).toBe(colors.strongToken);
  // 标题 run 带内联 color: black（#3006 根因），修复前被 markDocxThemeColors
  // 提亮成灰；修复后由 [data-docx-heading] 规则强制回标题 token。
  expect(colors.headingRunInline[0]).toContain("color: rgb(0, 0, 0)");
  expect(colors.bodyColor).not.toBe(colors.headingColor);
  expect(colors.bodyRunColor).not.toBe(colors.headingColor);

  await page.screenshot({
    path: `${ART_3006}/state-heading-color.png`,
  });
});

test("本地嵌入图渲染成功（naturalWidth > 0，本地通路）", async ({ page }) => {
  await boot(page);
  await openDocx(page, "/Users/test/sample-fidelity.docx");

  // 等图片解码完成（#3500 起走 blob: URL，异步解码，complete 稍晚为 true）。
  await page.waitForFunction(
    () => {
      const root = document.querySelector(
        '[data-testid="docx-viewer-content"]',
      ) as HTMLElement | null;
      const el = root?.querySelector("img") as HTMLImageElement | null;
      return !!el && el.complete;
    },
    { timeout: 10000 },
  );

  const img = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    const el = root.querySelector("img") as HTMLImageElement | null;
    return {
      found: el !== null,
      src: el?.getAttribute("src") ?? null,
      naturalWidth: el?.naturalWidth ?? 0,
    };
  });
  expect(img.found).toBe(true);
  // #3500：浏览器环境 docx-preview 走 Blob URL（blob:），字节不再内联为 data:。
  expect(img.src?.startsWith("blob:") || img.src?.startsWith("data:")).toBe(
    true,
  );
  expect(img.naturalWidth).toBeGreaterThan(0);
});

test("渲染期间远程请求数 = 0（A-5.2）", async ({ page }) => {
  const remoteRequests: string[] = [];
  page.on("request", (req) => {
    const url = req.url();
    if (/^https?:\/\//.test(url) && !url.includes("localhost")) {
      remoteRequests.push(url);
    }
  });
  await boot(page);
  await openDocx(page, "/Users/test/sample-fidelity.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
  );
  expect(remoteRequests).toEqual([]);
});

test("损坏 docx：可读错误态（不崩、不显示二进制、无内容容器）", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript({
    content: `window.__biaoyue_docx_fail__ = ["/Users/test/broken.docx"];`,
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openDocx(page, "/Users/test/broken.docx");

  const viewer = page.getByTestId("docx-viewer");
  await expect(viewer).toHaveCount(1);
  await expect(viewer).toContainText("不是有效的 Word 文档");
  await expect(page.getByTestId("docx-viewer-content")).toHaveCount(0);
  // 不显示二进制（错误态文本不含 ZIP magic 的 base64 形态）。
  const text = (await viewer.innerText()) ?? "";
  expect(text).not.toContain("UEsDB");
  // 只读：CM6 隐藏。
  const cm = page.locator(".cm-editor");
  await expect(cm).toHaveCount(1);
  await expect(cm).toBeHidden();
});

test("docx 页签不可保存（Cmd+S 不写盘）", async ({ page }) => {
  await boot(page);
  await openDocx(page, "/Users/test/sample-fidelity.docx");
  await expect(page.getByTestId("docx-viewer-content")).toHaveCount(1);

  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    w.__saved_files__ = {};
    w.__save_calls__ = [];
  });
  await page.keyboard.press("Meta+s");
  await page.waitForTimeout(400);

  const saved = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return (w.__save_calls__ as unknown[])?.length ?? 0;
  });
  expect(saved).toBe(0);
});

test("二进制传输（#3039）：打开 docx 走 asset URL fetch，read_file_base64 严格 0 次", async ({
  page,
}) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const internals = (
      window as unknown as {
        __TAURI_INTERNALS__: {
          invoke: (cmd: string, args?: unknown) => unknown;
        };
      }
    ).__TAURI_INTERNALS__;
    const original = internals.invoke;
    const counts: Record<string, number> = {};
    w.__invoke_counts__ = counts;
    internals.invoke = function (cmd: string, args?: unknown) {
      counts[cmd] = (counts[cmd] ?? 0) + 1;
      return original.call(internals, cmd, args);
    };
  });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });

  await openDocx(page, "/Users/test/transport.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
  );

  const observed = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    return {
      counts: (w.__invoke_counts__ ?? {}) as Record<string, number>,
      urls: (w.__biaoyue_fetch_asset_urls__ ?? []) as string[],
    };
  });
  expect(observed.counts.read_file_base64 ?? 0).toBe(0);
  expect(observed.urls.some((u) => u.startsWith("asset://localhost/"))).toBe(
    true,
  );
});

test("只读：无 contenteditable / 无编辑入口 / 无 CM6 内容", async ({
  page,
}) => {
  await boot(page);
  await openDocx(page, "/Users/test/sample-fidelity.docx");
  await expect(page.getByTestId("docx-viewer-content")).toContainText(
    "Sample Fidelity Document",
  );

  const dom = await page.evaluate(() => {
    const root = document.querySelector(
      '[data-testid="docx-viewer-content"]',
    ) as HTMLElement;
    return {
      contenteditable: root.querySelectorAll("[contenteditable]").length,
      textareas: root.querySelectorAll("textarea").length,
      cmInViewer: root.querySelectorAll(".cm-editor").length,
    };
  });
  expect(dom.contenteditable).toBe(0);
  expect(dom.textareas).toBe(0);
  expect(dom.cmInViewer).toBe(0);
  await expectNoModeToggleInMenu(page);
});
