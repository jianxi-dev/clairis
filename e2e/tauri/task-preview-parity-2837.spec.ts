import { test, expect, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import path from "node:path";

const OUT = path.join(process.cwd(), ".artifacts", "2837", "screens");

// 中汽系统搭建情况对称1110.repaired.md L21-33 结构（空行 + 2 空格缩进任务行 / 第二块任务 / 深层空任务）
const SAMPLE_DOC = [
  "- 蓝山咖啡",
  "- 索拉卡",
  "- 莱克斯顿",
  "",
  "",
  "  - [ ] 上课两地分居司法考试发；安家费设计费思考；",
  "  - [ ] 杀戮空间收到烦死了快递费多少f",
  "  - [ ] 索拉卡党风建设开了房酸辣粉",
  "",
  "- [ ] sdlk",
  "- [ ] sdlkf",
  "      - [ ] ",
  "      - [ ] ",
  "",
].join("\n");

// 宽松嵌套列表：marked 会把 checkbox 包进 <p>，用于验证深层嵌套空任务项前无列表符号
const NESTED_EMPTY_DOC = [
  "- [ ] 父任务",
  "",
  "  - [ ] ",
  "",
  "  - [ ] 子任务",
  "",
].join("\n");

const ADJACENT_TASK_DOC = "- [ ] 父任务\n  - [ ] 子任务\n";
const ADJACENT_LIST_DOC = "- 父项\n  - [ ] 子任务\n";

async function boot(page: Page, doc: string): Promise<void> {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto("/", { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((content) => {
    const w = window as unknown as {
      __biaoyue_openFile__: (p: string, c: string, t: string) => void;
      __biaoyue_store__: {
        getState: () => {
          setScene: (s: string) => void;
          setEditorMode: (m: string) => void;
        };
      };
    };
    w.__biaoyue_store__.getState().setScene("workspace");
    w.__biaoyue_openFile__(
      "/tmp/task-parity-2837.md",
      content,
      "task-parity-2837.md",
    );
    w.__biaoyue_store__.getState().setEditorMode("edit");
  }, doc);
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function setMode(page: Page, mode: "edit" | "preview"): Promise<void> {
  await page.evaluate((m) => {
    (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => { setEditorMode: (x: string) => void };
        };
      }
    ).__biaoyue_store__
      .getState()
      .setEditorMode(m);
  }, mode);
  await page
    .locator(mode === "preview" ? ".preview-content" : ".cm-content")
    .waitFor({ timeout: 10000 });
  await page.waitForTimeout(250);
}

async function editorTasks(
  page: Page,
): Promise<Array<{ text: string; depth: number; pad: number; boxX: number }>> {
  return page.locator(".cm-content .cm-line.cm-list").evaluateAll((els) =>
    els
      .map((el) => {
        const box = el.querySelector(".cm-task-checkbox");
        if (!box) return null;
        const r = box.getBoundingClientRect();
        return {
          text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
          depth: Number(el.style.getPropertyValue("--list-depth") || 0),
          pad: parseFloat(getComputedStyle(el).paddingInlineStart),
          boxX: r.x,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null),
  );
}

async function previewTasks(page: Page): Promise<
  Array<{
    text: string;
    depth: number;
    listStyle: string;
    inputX: number;
    appearance: string;
    radius: string;
  }>
> {
  return page.locator(".preview-content li").evaluateAll((els) => {
    const root = document.querySelector(".preview-content");
    return els
      .map((el) => {
        const input = el.querySelector(
          ':scope > input[type="checkbox"], :scope > p:first-child > input[type="checkbox"]',
        );
        if (!input) return null;
        const r = input.getBoundingClientRect();
        const cs = getComputedStyle(input);
        let depth = 0;
        let p = el.parentElement;
        while (p && p !== root) {
          if (p.tagName === "LI") depth += 1;
          p = p.parentElement;
        }
        return {
          text: (el.textContent ?? "").replace(/\s+/g, " ").trim(),
          depth,
          listStyle: getComputedStyle(el).listStyleType,
          inputX: r.x,
          appearance: cs.appearance,
          radius: cs.borderRadius,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);
  });
}

async function docContent(page: Page): Promise<string> {
  return page.evaluate(() => {
    const st = (
      window as unknown as {
        __biaoyue_store__: {
          getState: () => {
            activeTabId: string;
            tabs: Record<string, { content?: string } | undefined>;
          };
        };
      }
    ).__biaoyue_store__.getState();
    return st.tabs[st.activeTabId]?.content ?? "";
  });
}

async function fontSize(page: Page): Promise<number> {
  return page.evaluate(() => {
    const el =
      document.querySelector(".preview-content") ??
      document.querySelector(".cm-content");
    return parseFloat(getComputedStyle(el!).fontSize);
  });
}

test("中汽样本 L26-28 空行 + 2 空格缩进任务行：编辑态与预览态缩进层级与位置一致", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  await boot(page, SAMPLE_DOC);
  const fs = await fontSize(page);
  const edit = await editorTasks(page);
  expect(edit).toHaveLength(7);
  expect(edit.map((row) => row.depth)).toEqual([1, 1, 1, 0, 0, 1, 1]);
  expect(edit.map((row) => row.text)).toEqual([
    expect.stringContaining("上课"),
    expect.stringContaining("杀戮"),
    expect.stringContaining("索拉卡"),
    "sdlk",
    "sdlkf",
    "",
    "",
  ]);
  const editSample = edit.slice(0, 5);
  await page.screenshot({ path: path.join(OUT, "1-sample-edit.png") });

  await setMode(page, "preview");
  const preview = await previewTasks(page);
  expect(preview).toHaveLength(7);
  expect(preview.map((row) => row.depth)).toEqual([1, 1, 1, 0, 0, 1, 1]);
  expect(preview.map((row) => row.text)).toEqual([
    expect.stringContaining("上课"),
    expect.stringContaining("杀戮"),
    expect.stringContaining("索拉卡"),
    "sdlk",
    "sdlkf",
    "",
    "",
  ]);
  expect(preview.every((row) => row.listStyle === "none")).toBe(true);
  expect(preview.every((row) => row.appearance === "none")).toBe(true);
  for (let i = 0; i < 7; i += 1) {
    expect(Math.abs(edit[i]!.boxX - preview[i]!.inputX)).toBeLessThanOrEqual(2);
  }
  const editStep = editSample[0]!.boxX - editSample[3]!.boxX;
  const previewStep = preview[0]!.inputX - preview[3]!.inputX;
  expect(Math.abs(editStep - fs * 1.5)).toBeLessThanOrEqual(2);
  expect(Math.abs(previewStep - fs * 1.5)).toBeLessThanOrEqual(2);
  expect(Math.abs(editStep - previewStep)).toBeLessThanOrEqual(2);
  await page.screenshot({ path: path.join(OUT, "2-sample-preview.png") });
});

test("预览态深层嵌套空任务（marked p 包裹 checkbox）前无圆点/数字列表符号", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  await boot(page, NESTED_EMPTY_DOC);
  await setMode(page, "preview");
  const preview = await previewTasks(page);
  // 父任务 + 深层空任务 + 子任务（marked 对宽松嵌套列表输出 p 包裹 checkbox）
  expect(preview.length).toBeGreaterThanOrEqual(2);
  const nested = preview.filter((row) => row.depth === 1);
  expect(nested.length).toBeGreaterThanOrEqual(1);
  expect(nested.some((row) => row.text.trim() === "")).toBe(true);
  for (const row of preview) {
    expect(row.listStyle).toBe("none");
    expect(row.appearance).toBe("none");
    expect(row.radius).toBe("50%");
  }
  await page.screenshot({ path: path.join(OUT, "3-nested-empty-preview.png") });
});

test("正常相邻父行的嵌套任务缩进不回归（父任务/父普通列表项）", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  const fs = await (async () => {
    await boot(page, ADJACENT_TASK_DOC);
    return fontSize(page);
  })();
  const edit = await editorTasks(page);
  expect(edit.map((row) => row.depth)).toEqual([0, 1]);
  expect(Math.abs(edit[1]!.pad - edit[0]!.pad - fs * 1.5)).toBeLessThanOrEqual(
    2,
  );
  expect(edit[1]!.boxX - edit[0]!.boxX).toBeGreaterThan(10);

  await setMode(page, "preview");
  const preview = await previewTasks(page);
  expect(preview.map((row) => row.depth)).toEqual([0, 1]);
  expect(preview.every((row) => row.listStyle === "none")).toBe(true);
  expect(
    Math.abs(preview[1]!.inputX - preview[0]!.inputX - fs * 1.5),
  ).toBeLessThanOrEqual(2);
  expect(Math.abs(edit[1]!.boxX - preview[1]!.inputX)).toBeLessThanOrEqual(2);
  await page.screenshot({
    path: path.join(OUT, "4-adjacent-task-parent-preview.png"),
  });

  // 普通列表项下的相邻嵌套任务：编辑态/预览态同级一致
  await boot(page, ADJACENT_LIST_DOC);
  const editList = await editorTasks(page);
  expect(editList).toHaveLength(1);
  expect(editList[0]!.depth).toBe(1);
  await setMode(page, "preview");
  const previewList = await previewTasks(page);
  expect(previewList).toHaveLength(1);
  expect(previewList[0]!.depth).toBe(1);
  expect(previewList[0]!.listStyle).toBe("none");
  expect(
    Math.abs(editList[0]!.boxX - previewList[0]!.inputX),
  ).toBeLessThanOrEqual(2);
});

test("编辑↔预览往返切换无残留半态：缩进位置与源码保持不变", async ({
  page,
}) => {
  mkdirSync(OUT, { recursive: true });
  await boot(page, SAMPLE_DOC);
  const beforeContent = await docContent(page);
  const edit1 = await editorTasks(page);
  await setMode(page, "preview");
  const preview1 = await previewTasks(page);
  await setMode(page, "edit");
  const edit2 = await editorTasks(page);
  expect(edit2).toEqual(edit1);
  expect(await docContent(page)).toBe(beforeContent);
  await page.screenshot({ path: path.join(OUT, "5-roundtrip-edit.png") });
  await setMode(page, "preview");
  const preview2 = await previewTasks(page);
  expect(preview2).toEqual(preview1);
});
