// 精确复现「拖拽 → 松手在窗口外」+ 检查 data-bar-dragging 泄漏的可见后果。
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

const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
const box = await bar.boundingBox();
console.log("bar box:", box);

// 拖到窗口外（负坐标）松手
await page.mouse.move(box.x + box.width / 2, box.y + 3);
await page.mouse.down();
await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
await page.waitForTimeout(200);
await page.mouse.move(-10, -10, { steps: 5 });
await page.mouse.up();
await page.waitForTimeout(600);

const s = await page.evaluate(() => {
  const line = document.querySelector(".cm-table-drop-line");
  const wrap = document.querySelector(".cm-table-wrap");
  const cell = document.querySelector(".cm-table td");
  return {
    dropLine: line
      ? {
          connected: line.isConnected,
          opacity: line.style.opacity,
          rect: (() => {
            const r = line.getBoundingClientRect();
            return { x: r.left, y: r.top, w: r.width, h: r.height };
          })(),
        }
      : null,
    wrapCls: wrap?.className,
    wrapData: wrap?.getAttribute("data-bar-dragging"),
    cellCursor: cell ? getComputedStyle(cell).cursor : null,
    bodyCls: document.body.className,
  };
});
console.log("after release-outside:", JSON.stringify(s));

// 再滚动看是否残留
await page.evaluate(() => {
  document.querySelector(".cm-scroller").scrollTop = 300;
});
await page.waitForTimeout(400);
const s2 = await page.evaluate(() => {
  const line = document.querySelector(".cm-table-drop-line");
  return {
    dropLine: line ? { connected: line.isConnected, opacity: line.style.opacity } : null,
    wrapData: document.querySelector(".cm-table-wrap")?.getAttribute("data-bar-dragging"),
  };
});
console.log("after scroll:", JSON.stringify(s2));

await page.screenshot({ path: ".artifacts/2227/probe-release-outside.png" });
await browser.close();
