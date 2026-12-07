import { test, expect, type Page } from "@playwright/test";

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

/** 当前 CM6 文档源码（编辑中的真实状态，非 store 副本）。 */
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

/** 点击第 index 行文字的中间字符，把光标放进行内（非行尾）。 */
async function clickLineMiddle(page: Page, index: number): Promise<void> {
  const pos = await page.evaluate((idx) => {
    const lineEl = document.querySelectorAll(".cm-content .cm-line")[idx];
    const textNode = Array.from(lineEl.childNodes).find(
      (n) => n.nodeType === 3 && n.nodeValue && n.nodeValue.trim().length > 0,
    );
    const range = document.createRange();
    const len = textNode?.nodeValue?.length ?? 0;
    range.setStart(textNode!, Math.floor(len / 2));
    range.setEnd(textNode!, Math.floor(len / 2));
    const rect = range.getBoundingClientRect();
    return { x: rect.x, y: rect.y + rect.height / 2 };
  }, index);
  await page.mouse.click(pos.x, pos.y);
}

/** 点击第 index 行末尾，把光标放到行尾。 */
async function clickLineEnd(page: Page, index: number): Promise<void> {
  const line = page.locator(".cm-content .cm-line").nth(index);
  const box = (await line.boundingBox())!;
  await page.mouse.click(box.x + box.width - 2, box.y + box.height / 2);
}

test("第 3 层无序项行内回车：不劈行，新行标记在文字之前", async ({
  page,
}) => {
  await openDoc(page, "/tmp/list-depth3-mid-2228.md", "- lskdf\n  - skd\n    - slkdjf");
  await clickLineMiddle(page, 2);
  await page.keyboard.press("Enter");
  await page.keyboard.type("skldfj");

  await expect.poll(() => editorDoc(page)).toBe(
    "- lskdf\n  - skd\n    - slkdjf\n    - skldfj",
  );

  // 新行是第 3 层：深度类与上一行一致，标记（::before 圆点）在文字之前。
  const lines = await page.locator(".cm-content .cm-line").evaluateAll((els) =>
    els.map((el) => ({
      text: el.textContent,
      depth: el.style.getPropertyValue("--list-depth"),
      before: getComputedStyle(el, "::before").content,
    })),
  );
  expect(lines).toHaveLength(4);
  expect(lines[3]!.text).toBe("    skldfj");
  expect(lines[3]!.depth).toBe("2");
  expect(lines[3]!.before).toBe('"•"');
  // 原行文字完整保留，未被劈成两段。
  expect(lines[2]!.text).toBe("    slkdjf");
});

test("第 3 层无序项行尾回车：续写同级新项（既有行为不变）", async ({
  page,
}) => {
  await openDoc(page, "/tmp/list-depth3-tail-2228.md", "- 甲\n  - 乙\n    - 丙");
  await clickLineEnd(page, 2);
  await page.keyboard.press("Enter");
  await page.keyboard.type("丁");

  await expect.poll(() => editorDoc(page)).toBe(
    "- 甲\n  - 乙\n    - 丙\n    - 丁",
  );
  const lines = await page.locator(".cm-content .cm-line").evaluateAll((els) =>
    els.map((el) => ({
      text: el.textContent,
      depth: el.style.getPropertyValue("--list-depth"),
    })),
  );
  expect(lines[3]!.text).toBe("    丁");
  expect(lines[3]!.depth).toBe("2");
});

test("第 2 层无序项行内回车不劈行（防回归）", async ({ page }) => {
  await openDoc(page, "/tmp/list-depth2-mid-2228.md", "- 甲\n  - 乙");
  await clickLineMiddle(page, 1);
  await page.keyboard.press("Enter");
  await page.keyboard.type("丙");

  await expect.poll(() => editorDoc(page)).toBe("- 甲\n  - 乙\n  - 丙");
});

test("第 3 层有序项行内回车：编号递增且不劈行", async ({ page }) => {
  await openDoc(page, "/tmp/list-depth3-ordered-2228.md", "1. 甲\n   1. 乙\n      1. 丙");
  await clickLineMiddle(page, 2);
  await page.keyboard.press("Enter");
  await page.keyboard.type("丁");

  await expect.poll(() => editorDoc(page)).toBe(
    "1. 甲\n   1. 乙\n      1. 丙\n      2. 丁",
  );
});

test("第 3 层任务项行内回车：新项未勾选且不劈行", async ({ page }) => {
  await openDoc(page, "/tmp/list-depth3-task-2228.md", "- [ ] 甲\n  - [ ] 乙\n    - [ ] 丙");
  await clickLineMiddle(page, 2);
  await page.keyboard.press("Enter");
  await page.keyboard.type("丁");

  await expect.poll(() => editorDoc(page)).toBe(
    "- [ ] 甲\n  - [ ] 乙\n    - [ ] 丙\n    - [ ] 丁",
  );
  const checkboxes = await page
    .locator(".cm-content .cm-task-checkbox")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-checked")));
  expect(checkboxes).toEqual(["false", "false", "false", "false"]);
});
