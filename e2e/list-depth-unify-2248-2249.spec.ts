import { test, expect, type Page } from "@playwright/test";
import { openMarkdownInEdit } from "./helpers/ui-probe";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;

test.beforeEach(async ({ page }) => {
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 10000 });
});

async function openDoc(page: Page, path: string, body: string): Promise<void> {
  await page.evaluate(
    ({ p, b }) => {
      const store = (window as unknown as Record<string, any>)
        .__biaoyue_store__;
      (window as unknown as Record<string, any>).__biaoyue_openFile__(
        p,
        b,
        p.split("/").pop(),
      );
      store.getState().setEditorMode("edit");
    },
    { p: path, b: body },
  );
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
}

async function editorDoc(page: Page): Promise<string> {
  return page.evaluate(() => {
    const view = (
      window as unknown as {
        __biaoyue_editor_ref__: {
          getActiveEditorView: () => { state: { doc: { toString(): string } } };
        };
      }
    ).__biaoyue_editor_ref__.getActiveEditorView();
    return view.state.doc.toString();
  });
}

/** 编辑态列表行的树深度与 ::before 圆点。 */
async function listLines(page: Page): Promise<
  Array<{ text: string; depth: string; before: string; pad: number }>
> {
  return page.locator(".cm-content .cm-line.cm-list").evaluateAll((els) =>
    els.map((el) => ({
      text: el.textContent,
      depth: el.style.getPropertyValue("--list-depth"),
      before: getComputedStyle(el, "::before").content,
      pad: parseFloat(getComputedStyle(el).paddingInlineStart),
    })),
  );
}

/** 点第 index 行行尾，把光标放到行尾。 */
async function clickLineEnd(page: Page, index: number): Promise<void> {
  const line = page.locator(".cm-content .cm-line").nth(index);
  const box = (await line.boundingBox())!;
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
}

test("4 空格缩进三层：树深 0/1/2，圆点不消失", async ({ page }) => {
  await openDoc(
    page,
    "/tmp/depth-4space-2248.md",
    "- 甲\n    - 乙\n        - 丙",
  );

  const lines = await listLines(page);
  expect(lines.map((l) => l.depth)).toEqual(["0", "1", "2"]);
  expect(lines.every((l) => l.before === '"•"')).toBe(true);
  // 缩进逐层递增（计算式）。
  for (let i = 1; i < lines.length; i += 1) {
    expect(lines[i]!.pad).toBeGreaterThan(lines[i - 1]!.pad);
  }

  // 点击首行圆点区域后，圆点仍在（#2248 回归）。
  const first = page.locator(".cm-content .cm-line.cm-list").first();
  const box = (await first.boundingBox())!;
  await page.mouse.click(box.x + 4, box.y + box.height / 2);
  const after = await listLines(page);
  expect(after[0]!.before).toBe('"•"');
  expect(after[0]!.depth).toBe("0");
});

test("深层不限制：12 层树深 0..11，第 12 层仍写深度", async ({ page }) => {
  const lines = ["- L1"];
  for (let i = 2; i <= 12; i += 1) {
    lines.push(`${" ".repeat((i - 1) * 2)}- L${i}`);
  }
  await openDoc(page, "/tmp/depth-12-2248.md", lines.join("\n"));

  const depths = (await listLines(page)).map((l) => l.depth);
  expect(depths).toHaveLength(12);
  expect(depths[11]).toBe("11");
  // 视觉缩进在 8 层饱和：第 9 层起 padding 不再增加。
  const pads = (await listLines(page)).map((l) => l.pad);
  expect(pads[7]).toBeLessThan(pads[8]);
  expect(pads[8]).toBe(pads[11]);
});

test("12 层空项回车：掉出列表而非掉出文档", async ({ page }) => {
  const lines = ["- L1"];
  for (let i = 2; i <= 12; i += 1) {
    lines.push(`${" ".repeat((i - 1) * 2)}- L${i}`);
  }
  lines.push(`${" ".repeat(11 * 2)}- `);
  await openDoc(page, "/tmp/depth-12-enter-2248.md", lines.join("\n"));

  await clickLineEnd(page, 12);
  await page.keyboard.press("Enter");
  // 空项无子项 → 退出列表成为段落（三态之「退出列表」）：末行缩进被剥掉。
  const body = lines.slice(0, 12);
  await expect.poll(() => editorDoc(page)).toBe(`${body.join("\n")}\n`);
});

test("标注内 4 空格三层：圆点与缩进正确、不残留 -", async ({ page }) => {
  await openDoc(
    page,
    "/tmp/callout-depth-2249.md",
    ["> [!NOTE] 标注", "> - 甲", ">     - 乙", ">         - 丙", ">"].join(
      "\n",
    ),
  );

  const content = page.locator(".cm-callout-content").first();
  await expect(content).toBeVisible();
  const rows = await content.locator(".cm-list").evaluateAll((els) =>
    els.map((el) => ({
      text: el.textContent,
      depth: el.style.getPropertyValue("--list-depth"),
      before: getComputedStyle(el, "::before").content,
    })),
  );
  expect(rows.map((r) => r.text)).toEqual(["甲", "乙", "丙"]);
  expect(rows.map((r) => r.depth)).toEqual(["0", "1", "2"]);
  expect(rows.every((r) => r.before === '"•"')).toBe(true);
  // 正文不残留 `-` 标记。
  expect(await content.innerText()).not.toMatch(/^\s*-\s/m);
});

test("标注内 4 层空项回车：新行仍在列表内", async ({ page }) => {
  await openDoc(
    page,
    "/tmp/callout-depth-enter-2249.md",
    [
      "> [!NOTE] 标注",
      "> - 甲",
      ">     - 乙",
      ">         - 丙",
      ">             - ",
      "> ",
    ].join("\n"),
  );

  const content = page.locator(".cm-callout-content").first();
  await content.click();
  const area = page.locator('[data-testid="cm-callout-editor"]');
  await expect(area).toBeVisible();
  const nested = area.locator(".cm-content");
  await nested.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("丁");

  // 嵌套编辑器内新行仍是列表项（不掉出 cm-list）。
  const nestedLines = await area
    .locator(".cm-line")
    .evaluateAll((els) => els.map((el) => el.className));
  expect(nestedLines.some((c) => c.includes("cm-list"))).toBe(true);
  expect(await area.innerText()).toContain("丁");
});
