import { test, expect, type Page } from "@playwright/test";
import { switchPaneToEdit } from "./helpers/pane-mode";

const APP_URL = `http://localhost:${process.env.PW_DEV_PORT ?? "1424"}`;
const CAPSULE = '[data-testid="selection-capsule"]';
const CALLOUT_BAR = ".cm-callout-bar";
const DOC = [
  "第一段正文，用来选中测试。",
  "",
  "> [!NOTE] 标题",
  "> 标注里的内容",
  "",
  "![img](assets/a.png)",
  "",
  "| A | B |",
  "| --- | --- |",
  "| 1 | 2 |",
  "",
  "第二段正文。",
].join("\n");

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP_URL, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate(
    (c) => (window as any).__biaoyue_openFile__("/tmp/2885.md", c, "2885.md"),
    DOC,
  );
  await switchPaneToEdit(page);
  await page.waitForTimeout(300);
}

test("[#2885] 纸面外/块两侧留白单击与双击不选中正文、不弹任何工具条", async ({
  page,
}) => {
  await open(page);
  const line = page.locator(".cm-line").first();
  const boxes = await page.evaluate(() => {
    const q = (sel: string) => {
      const el = document.querySelector(sel) as HTMLElement | null;
      return el ? el.getBoundingClientRect().toJSON() : null;
    };
    return {
      line: q(".cm-line"),
      content: q(".cm-content"),
      callout: q(".cm-callout"),
      image: q(".cm-image-widget, .cm-image"),
    };
  });
  expect(boxes.line).not.toBeNull();
  expect(boxes.content).not.toBeNull();
  expect(boxes.callout).not.toBeNull();
  expect(boxes.image).not.toBeNull();

  const blanks: Array<[string, number, number]> = [
    [
      "标注左侧留白",
      boxes.callout!.x - 30,
      boxes.callout!.y + boxes.callout!.height / 2,
    ],
    [
      "图片左侧留白",
      boxes.image!.x - 80,
      boxes.image!.y + boxes.image!.height / 2,
    ],
    ["纸面左内边距", boxes.content!.x + 8, 300],
    ["纸面外区域", 180, 300],
  ];

  for (const [name, x, y] of blanks) {
    // 先建立真实文字选区 + 胶囊（工具条已出现），再点击/双击留白。
    await line.click({ clickCount: 3 });
    await expect(page.locator(CAPSULE)).toBeVisible({ timeout: 3000 });
    await page.mouse.click(x, y);
    await page.waitForTimeout(250);
    await expect(
      page.locator(CAPSULE),
      `${name} 单击后无选区工具条`,
    ).toHaveCount(0);
    await expect(
      page.locator(CALLOUT_BAR),
      `${name} 单击后无标注工具条`,
    ).toHaveCount(0);

    await line.click({ clickCount: 3 });
    await expect(page.locator(CAPSULE)).toBeVisible({ timeout: 3000 });
    await page.mouse.dblclick(x, y);
    await page.waitForTimeout(300);
    await expect(
      page.locator(CAPSULE),
      `${name} 双击后无选区工具条`,
    ).toHaveCount(0);
    await expect(
      page.locator(CALLOUT_BAR),
      `${name} 双击后无标注工具条`,
    ).toHaveCount(0);
    const selected = await page.evaluate(
      () => window.getSelection()?.toString() ?? "",
    );
    expect(selected, `${name} 双击后不选中正文`).toBe("");
  }

  // 真实文字双击仍应选词并弹胶囊。
  await page.mouse.dblclick(boxes.line!.x + 40, boxes.line!.y + 14);
  await expect(page.locator(CAPSULE)).toBeVisible({ timeout: 3000 });
  expect(
    await page.evaluate(() => window.getSelection()?.toString() ?? ""),
  ).not.toBe("");

  // 点击标注内容本体仍唤出标注工具条。
  await page.locator(".cm-callout-content").first().click();
  await expect(page.locator(CALLOUT_BAR)).toBeVisible({ timeout: 3000 });
});
