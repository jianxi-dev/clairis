// 验证 data-bar-dragging 泄漏的可见后果 + 用户场景（拖列条松手在窗外）。
import { chromium } from "playwright";

const APP = "http://localhost:1426";
const DOC = [
  "| 姓名 | 城市 | 备注 |",
  "| --- | --- | --- |",
  "| 甲 | 北京 | 测试内容 |",
  "| 乙 | 上海 | 测试内容 |",
].join("\n");

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
await page.addInitScript({ path: "./e2e/mocks/tauri-mock.js" });
await page.goto(APP, { waitUntil: "networkidle" });
await page.waitForSelector('[data-testid="pane-header"]', { timeout: 15000 });
await page.evaluate((content) => {
  window.__biaoyue_openFile__("/Users/test/right-edge.md", content, "right-edge.md");
}, DOC);
const modeBtn = page.locator('[data-testid="pane-mode"]').first();
if ((await modeBtn.getAttribute("data-mode")) !== "edit") await modeBtn.click();
await page.locator(".cm-content").waitFor({ timeout: 10000 });
await page.waitForTimeout(600);

async function read(label) {
  const s = await page.evaluate(() => {
    const line = document.querySelector(".cm-table-drop-line");
    const wrap = document.querySelector(".cm-table-wrap");
    const cell = document.querySelector(".cm-table td");
    const cs = cell ? getComputedStyle(cell) : null;
    return {
      dropLine: line ? { connected: line.isConnected, opacity: line.style.opacity } : null,
      wrapCls: wrap?.className,
      wrapData: wrap?.getAttribute("data-bar-dragging"),
      cellCursor: cs?.cursor,
      cellColor: cs?.color,
      bodyCls: document.body.className,
    };
  });
  console.log(`[${label}]`, JSON.stringify(s));
}

await read("load");

const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
const box = await bar.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + 3);
await page.mouse.down();
await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
await page.waitForTimeout(250);
await read("drag-active");

// 松手在窗外
await page.mouse.move(-20, -20, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(600);
await read("after-release-outside");

// 悬停单元格看 cursor
await page.mouse.move(200, 300);
await page.waitForTimeout(300);
const hover = await page.evaluate(() => {
  const cell = document.querySelector(".cm-table td");
  return cell ? getComputedStyle(cell).cursor : null;
});
console.log("[hover-cell cursor]", hover);

await browser.close();
