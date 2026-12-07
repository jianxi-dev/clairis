// 用户场景：拖列条 → 松手在窗口外（负坐标）→ 检查残留。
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
    return {
      dropLine: line
        ? {
            connected: line.isConnected,
            opacity: line.style.opacity,
            rect: (() => {
              const r = line.getBoundingClientRect();
              return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) };
            })(),
          }
        : null,
      wrapCls: wrap?.className,
      wrapData: wrap?.getAttribute("data-bar-dragging"),
      bodyCls: document.body.className,
    };
  });
  console.log(`[${label}]`, JSON.stringify(s));
}

const bar = page.locator('[data-testid="cm-table-col-bar"]').first();
const box = await bar.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + 3);
await page.mouse.down();
await page.mouse.move(box.x + 80, box.y + 150, { steps: 10 });
await page.waitForTimeout(250);
await read("drag-active");

// 移出窗口（负坐标）松手
await page.mouse.move(-20, -20, { steps: 8 });
await page.mouse.up();
await page.waitForTimeout(600);
await read("after-release-outside-window");

// 滚动
await page.evaluate(() => {
  document.querySelector(".cm-scroller").scrollTop = 300;
});
await page.waitForTimeout(400);
await read("after-scroll");

await page.screenshot({ path: ".artifacts/2227/probe-user-outside.png" });
await browser.close();
