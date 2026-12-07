// 全面探测：表格拖拽各取消路径 + 用户场景（拖列条松手窗外）。
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const DOC = [
  "| 姓名 | 城市 | 备注 |",
  "| --- | --- | --- |",
  "| 甲 | 北京 | 测试内容 |",
  "| 乙 | 上海 | 测试内容 |",
].join("\n");

const browser = await chromium.launch({ headless: true });

async function fresh() {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
  await page.goto(APP, { waitUntil: "networkidle" });
  await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
  await page.evaluate((content) => {
    window.__biaoyue_openFile__(
      "/Users/test/right-edge.md",
      content,
      "right-edge.md",
    );
  }, DOC);
  const modeBtn = page.locator('[data-testid="pane-mode"]').first();
  if ((await modeBtn.getAttribute("data-mode")) !== "edit") await modeBtn.click();
  await page.locator(".cm-content").waitFor({ timeout: 10000 });
  await page.waitForTimeout(600);
  return page;
}

async function read(page, label) {
  const s = await page.evaluate(() => {
    const line = document.querySelector(".cm-table-drop-line");
    const wrap = document.querySelector(".cm-table-wrap");
    const cell = document.querySelector(".cm-table td");
    return {
      dropLine: line ? { connected: line.isConnected, opacity: line.style.opacity } : null,
      wrapCls: wrap?.className,
      wrapData: wrap?.getAttribute("data-bar-dragging"),
      cellCursor: cell ? getComputedStyle(cell).cursor : null,
      bodyCls: document.body.className,
    };
  });
  console.log(`[${label}]`, JSON.stringify(s));
}

async function startColDrag(page) {
  const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
  const box = await bar.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 3);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
  await page.waitForTimeout(250);
}

const scenarios = [
  ["escape-unfocused", async (page) => { await page.keyboard.press("Escape"); }],
  ["pointerup-outside", async (page) => { await page.mouse.move(-20, -20, { steps: 5 }); await page.mouse.up(); }],
  ["pointerup-editor", async (page) => { await page.mouse.move(600, 700, { steps: 5 }); await page.mouse.up(); }],
  ["pointercancel", async (page) => {
    await page.evaluate(() => window.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, cancelable: true })));
  }],
  ["window-blur", async (page) => { await page.evaluate(() => window.dispatchEvent(new Event("blur"))); }],
  ["switch-preview", async (page) => { await page.locator('[data-testid="pane-mode"]').click(); }],
  ["normal-pointerup", async (page) => { await page.mouse.up(); }],
];

for (const [name, action] of scenarios) {
  const page = await fresh();
  await startColDrag(page);
  await action(page);
  await page.waitForTimeout(600);
  await read(page, name);
  await page.close();
}

await browser.close();
